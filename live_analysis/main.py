import asyncio
import json
import time
import logging
import os
import sys
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from livekit import api, rtc
from livekit.agents import AgentServer, AgentSession, JobContext, JobExecutorType, JobProcess, UserInputTranscribedEvent, cli
from livekit.agents import inference, llm as lk_llm, stt as lk_stt, tts as lk_tts
from livekit.agents.voice import room_io
from livekit.plugins import elevenlabs, cartesia, noise_cancellation, openai, sarvam, silero

import backend
import redflags
import keys
import spool
from agents import (CAMPAIGN_TAGS, VedaAgent, hand_to_reception, LANGUAGE_NAMES, RECEPTION_PHONE, CallState, CampaignAgent, FollowUpAgent, IntakeAgent, InterpreterAgent, ScheduleNoticeAgent, SIP_TRUNK_ID,
                    returning_greeting, clean, last_language, warm_transfer,
                    trigger_emergency)
from live import LiveCopilot
from telemetry import TelemetryPublisher, enum_value, jsonable

ROOT = Path(__file__).resolve().parent.parent
API_URL = os.getenv("API_URL", "http://localhost:4000")
TELEMETRY_URL = os.getenv("TELEMETRY_URL", API_URL)
TELEMETRY_SHARED_SECRET = os.getenv("TELEMETRY_SHARED_SECRET", "veda-local-telemetry")
LOAD_THRESHOLD = float(os.getenv("LIVEKIT_LOAD_THRESHOLD", "0.95"))
AGENT_NAME = os.getenv("LIVEKIT_AGENT_NAME", "veda")
REQUIRED = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "OPENAI_API_KEY", "SARVAM_API_KEY"]
RECORDING = ["SUPABASE_URL", "SUPABASE_S3_ENDPOINT", "SUPABASE_S3_REGION", "SUPABASE_S3_ACCESS_KEY_ID",
             "SUPABASE_S3_SECRET_ACCESS_KEY", "SUPABASE_RECORDINGS_BUCKET"]
SARVAM_LANGS = {"en", "hi", "bn", "ta", "te", "gu", "kn", "ml", "mr", "pa", "od"}
IST = timezone(timedelta(hours=5, minutes=30))
# Silence check-ins: the first ask after this many seconds of silence, then the wait after each of the 3 asks.
SILENCE_FIRST = 10.0
SILENCE_WAITS = (10, 8, 5)
# Unclear audio: the caller spoke at least this long but no usable words came through (bad line, distortion,
# slurred speech). Counted with note_unclear; the third try in a row goes to reception.
UNCLEAR_MIN_SPEECH = 0.8
UNCLEAR_WAIT = 2.0

# Cartesia sonic-3 voices, one per language (Indian-accented). Our "od" is Cartesia's "or"; Odia uses the Punjabi
# voice (sonic-3 voices speak any of their languages).
CARTESIA_VOICES = {
    "en": "e6b71342-48f1-4c70-a13a-d197b176ff24",  # Sana - Friendly Concierge, same voice as Hindi so Hinglish callers hear one person
    "hi": "e6b71342-48f1-4c70-a13a-d197b176ff24",
    "bn": "d23ab7c3-2d90-4e26-aab9-a06766086ef7",
    "gu": "5ef8514d-954b-4f57-a8c8-c211c0dba93a",
    "kn": "e8e5fffb-252c-436d-b842-8879b84445b6",
    "ml": "b426013c-002b-4e89-8874-8cd20b68373a",  # Latha - Friendly Host: clearest in the round-trip test (voice_check.py)
    "mr": "07bc462a-c644-49f1-baf7-82d5599131be",
    "pa": "991c62ce-631f-48b0-8060-2a0ebecbd15b",
    "od": "991c62ce-631f-48b0-8060-2a0ebecbd15b",  # unused: Cartesia has no Odia, Sarvam speaks it (agents.NO_CARTESIA)
    "ta": "fb7d8d97-9730-4165-bd79-36b5ce61b5f2",  # Janani - Calm Professional: clearest in the round-trip test
    "te": "cf061d8b-a752-4865-81a2-57570a6e0565",
    "ur": "9626c31c-bec5-4cca-baa8-f8ba9e84c8bc",
}
CARTESIA_CODES = {"od": "or"}


def cartesia_voice(lang: str, chosen: dict[str, str] | None = None) -> tuple[str, str]:
    """(Cartesia language code, voice id) for one of our language codes. Settings > Voice can pick other voices."""
    voices = {**CARTESIA_VOICES, **(chosen or {})}
    return CARTESIA_CODES.get(lang, lang), voices.get(lang, voices["hi"])


def provider_order(saved: str | None, available: dict[str, list], default: str) -> list[str]:
    """Provider names in the saved order, keeping only those that are known and have a key. If that leaves none
    (every chosen provider lacks a key), fall back to the default order so the call still has a voice."""
    names = [n.strip() for n in (saved or default).split(",") if n.strip() in available]
    usable = [n for n in dict.fromkeys(names) if available[n]]
    if not usable:
        usable = [n for n in default.split(",") if available[n]]
        log.warning("none of the chosen providers (%s) has a key; using %s", saved, usable)
    return usable


def per_language(messages: dict, key: str) -> dict[str, str]:
    """A per-language voice map saved in Settings > Voice (a JSON object of language -> voice), or {} if unset or unreadable."""
    try:
        m = json.loads(messages.get(key) or "{}")
        return {k: v for k, v in m.items() if isinstance(v, str) and v} if isinstance(m, dict) else {}
    except ValueError:
        return {}

# Render (and most hosts) tell a web service which port to bind through $PORT. 8081 is the local default.
HEALTH_PORT = int(os.getenv("PORT", "8081"))

log = logging.getLogger("live_analysis")


def idle_forever(missing: list[str]) -> None:
    logging.basicConfig(level=logging.INFO)
    log.warning("keys not set, agent idle: %s", ", ".join(missing))

    class Health(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"idle: keys not set")

        def log_message(self, *args):
            pass

    HTTPServer(("0.0.0.0", HEALTH_PORT), Health).serve_forever()


async def load_knowledge_base() -> str:
    kb = "\n\n".join(p.read_text(encoding="utf-8") for p in sorted((ROOT / "knowledge_base").glob("*.md")))
    learned = await backend.get("/v1/knowledge") or []
    if learned:
        kb += "\n\n# Answers added by the hospital team\n" + "\n".join(f'- Q: {e["question"]}\n  A: {e["answer"]}' for e in learned)
    return kb


async def load_messages() -> dict[str, str]:
    messages = json.loads((ROOT / "configurations" / "messages.json").read_text(encoding="utf-8"))
    messages.update(await backend.get("/v1/configuration/agent", timeout=3) or {})
    names = {"{bot_name}": messages["bot_name"], "{hospital_name}": messages["hospital_name"]}
    for key, value in messages.items():
        for placeholder, name in names.items():
            value = value.replace(placeholder, name)
        messages[key] = value
    return messages


async def start_recording(ctx: JobContext) -> str | None:
    if any(not os.getenv(k) for k in RECORDING):
        log.info("recording not configured, egress skipped")
        return None
    bucket = os.environ["SUPABASE_RECORDINGS_BUCKET"]
    path = f"{ctx.room.name}.ogg"
    await ctx.api.egress.start_room_composite_egress(
        api.RoomCompositeEgressRequest(
            room_name=ctx.room.name,
            audio_only=True,
            file_outputs=[
                api.EncodedFileOutput(
                    file_type=api.EncodedFileType.OGG,
                    filepath=path,
                    s3=api.S3Upload(
                        access_key=os.environ["SUPABASE_S3_ACCESS_KEY_ID"],
                        secret=os.environ["SUPABASE_S3_SECRET_ACCESS_KEY"],
                        region=os.environ["SUPABASE_S3_REGION"],
                        endpoint=os.environ["SUPABASE_S3_ENDPOINT"],
                        bucket=bucket,
                        force_path_style=True,
                    ),
                )
            ],
        )
    )
    return f"{os.environ['SUPABASE_URL'].rstrip('/')}/storage/v1/object/public/{bucket}/{path}"


# The API may be asleep (Render free tier wakes in about a minute), so keep trying for a while before giving up.
# POST /v1/calls/end is idempotent per room_name, so a retry after a timeout cannot create a duplicate call.
POST_RETRY_DELAYS = [3, 6, 10, 15, 15, 15, 15, 15]


async def post_call(payload: dict) -> None:
    for delay in [*POST_RETRY_DELAYS, None]:
        if await backend.post("/v1/calls/end", payload, timeout=10) is not None:
            return
        if delay is None:
            break
        await asyncio.sleep(delay)
    spool.save(payload)  # kept on disk; the next call sends it again


_background: set[asyncio.Task] = set()


async def _send_spooled(payload: dict) -> bool:
    return await backend.post("/v1/calls/end", payload, timeout=10) is not None


async def dial(ctx: JobContext, phone: str, identity: str) -> bool:
    """Outbound call over the SIP trunk (Plivo). Returns False when nobody answers."""
    try:
        await ctx.api.sip.create_sip_participant(api.CreateSIPParticipantRequest(
            room_name=ctx.room.name,
            sip_trunk_id=SIP_TRUNK_ID,
            sip_call_to=phone,
            participant_identity=identity,
            participant_name="Patient",
            krisp_enabled=True,
            wait_until_answered=True,
        ))
        return True
    except Exception as e:
        log.warning("outbound call to %s not answered: %s", phone[-4:].rjust(len(phone), "*"), e)
        return False


# Module level, not inside a function: LiveKit pickles these into its job processes.
def prewarm(proc: JobProcess) -> None:
    proc.userdata["vad"] = silero.VAD.load()


if os.getenv("RENDER"):
    server = AgentServer(
        setup_fnc=prewarm,
        job_executor_type=JobExecutorType.THREAD,
        num_idle_processes=0,
        port=HEALTH_PORT,
        shutdown_process_timeout=180.0,
        initialize_process_timeout=60.0,
        load_threshold=float("inf"),
    )
else:
    server = AgentServer(
        setup_fnc=prewarm,
        job_executor_type=JobExecutorType.PROCESS,
        num_idle_processes=int(os.getenv("LIVEKIT_IDLE_PROCESSES", "1")),
        port=HEALTH_PORT,
        shutdown_process_timeout=180.0,
        initialize_process_timeout=60.0,
        load_threshold=LOAD_THRESHOLD,
    )


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    ctx.log_context_fields = {"room_name": ctx.room.name}
    log.info("agent job entrypoint started")
    meta = json.loads(ctx.job.metadata or "{}")
    kind = meta.get("mode", "intake")
    await ctx.connect()
    log.info("agent connected to room")
    started = datetime.now(timezone.utc)
    telemetry = TelemetryPublisher(
        ctx.room,
        ctx.room.name,
        None,
        None,
        started.timestamp(),
        TELEMETRY_URL,
        TELEMETRY_SHARED_SECRET,
    )
    telemetry.emit("job_started", {"phase": "room_connected", "room": ctx.room.name})

    setup_finalized = False

    async def close_incomplete_setup() -> None:
        if setup_finalized or telemetry.closed:
            return
        telemetry.emit("session_ended", {"reason": "setup_failed", "llm_cost": telemetry.llm_cost_summary()})
        await telemetry.close()

    ctx.add_shutdown_callback(close_incomplete_setup)
    # Deliver any call saved while the API was down. Keep a reference so the task is not garbage-collected.
    _background.add(t := asyncio.create_task(spool.flush(_send_spooled)))
    t.add_done_callback(_background.discard)
    # With the time, so "earliest" and "today" can be worked out against OPD hours.
    today = datetime.now(IST).strftime("%A, %d %B %Y, %I:%M %p")
    try:
        messages, kb = await asyncio.gather(load_messages(), load_knowledge_base())
    except Exception as error:
        telemetry.emit("error", {"error": str(error), "source": "agent_setup"})
        await telemetry.close()
        raise
    state = CallState(messages=messages, knowledge_base=kb, today=today, room=ctx.room.name, kind=kind,
                      followup=meta.get("followup") or {})
    telemetry.attach(state=state)

    # Outbound legs (missed-call callback, follow-up) dial the patient first; browser tests skip dialling.
    phone = meta.get("phone")
    if kind in ("callback", "followup") and phone and meta.get("channel", "phone") == "phone":
        if not SIP_TRUNK_ID or not await dial(ctx, phone, f"patient-{ctx.room.name[-6:]}"):
            if kind == "followup":
                await backend.post(f'/v1/followups/{state.followup.get("id")}/attempt', {"status": "no_answer"})
            ctx.shutdown()
            return
        state.caller_phone = phone

    participant = await ctx.wait_for_participant()
    if participant.kind == rtc.ParticipantKind.PARTICIPANT_KIND_SIP and not state.caller_phone:
        state.caller_phone = participant.attributes.get("sip.phoneNumber")

    if kind == "interpreter":
        langs = meta.get("languages") or ["en", "hi"]
        state.interpreter_langs = (langs[0].split("-")[0], langs[1].split("-")[0])
        state.language = state.interpreter_langs[0]

    state.copilot = LiveCopilot(ctx.room.name, kind, today, state.caller_phone)
    # Caller ID: the same number called in the last 7 days -> greet by name and ask if it is the same issue.
    if kind in ("intake", "callback") and state.caller_phone:
        recent = await backend.get("/v1/calls/recent", {"phone": state.caller_phone}, timeout=3) or {}
        if recent.get("calls_this_week"):
            state.returning = recent
            if recent.get("language") in SARVAM_LANGS:
                state.language = recent["language"]  # start the voice in the language they used last time
            state.copilot.set_flag(repeat_calls=recent["calls_this_week"] + 1)
    elif kind == "followup" and state.caller_phone:
        # Outbound calls (follow-up, reminder, report, camp) open in the language the patient last spoke with Veda.
        recent = await backend.get("/v1/calls/recent", {"phone": state.caller_phone, "days": 180}, timeout=3) or {}
        if recent.get("calls_this_week") and recent.get("language") in SARVAM_LANGS:
            state.language = recent["language"]
    # A call-back after a silent call: open in the caller's language and say why we are calling.
    silence_retry = meta.get("reason") == "silence"
    if silence_retry and meta.get("language") in SARVAM_LANGS:
        state.language = meta["language"]
    if state.followup:
        n = state.followup.get("notice") or {}
        tag = CAMPAIGN_TAGS.get(n.get("campaign"), "Schedule update") if state.followup.get("kind") == "notice" else "Follow-up"
        state.copilot.details.update({"full_name": state.followup.get("patient_name"), "notes": f'{tag}: {state.followup.get("reason")}'})
    # Show the call on Live calls (and in the side-menu count) as soon as it starts, before anyone speaks.
    asyncio.create_task(state.copilot.publish())

    recording_url = None
    if kind != "interpreter":
        try:
            recording_url = await start_recording(ctx)
        except Exception:
            log.exception("egress failed to start; call continues without a recording")

    # Each part has a backup, so one provider failing mid-call does not drop the patient. Settings > Voice picks which
    # provider goes first for speech-to-text and for the voice; the others back it up in the order below.
    # gpt-4.1 -> gpt-4.1-mini for the model. A provider with no key set is skipped.
    vad = ctx.proc.userdata["vad"]
    # Several keys per provider (comma separated) take turns call by call; the rest back up the first (keys.py).
    # Keys saved in Settings > Voice win over .env.
    m = state.messages
    sarvam_keys = keys.rotated("SARVAM_API_KEY", m.get("sarvam_api_key"))
    openai_key = keys.keys("OPENAI_API_KEY", m.get("openai_api_key"))[:1]
    openai_kw = {"api_key": openai_key[0]} if openai_key else {}
    sarvam_stt = [sarvam.STT(api_key=k, model="saaras:v3", mode="transcribe", language="unknown") for k in sarvam_keys]
    openai_stt = [openai.STT(model="gpt-4o-mini-transcribe", detect_language=True, **openai_kw)]
    # Settings > Voice sets the order; a provider left out is switched off, one without a key is skipped.
    stt_by_name = {"sarvam": sarvam_stt, "openai": openai_stt}
    stt_names = provider_order(state.messages.get("stt_order"), stt_by_name, "sarvam,openai")
    stts = [s for n in stt_names for s in stt_by_name[n]]

    # Voices per provider and language from Settings > Voice; a language left blank uses the provider's default voice.
    lang0 = state.language or "en"
    chosen = per_language(state.messages, "cartesia_voices")
    sarvam_by_lang = per_language(state.messages, "sarvam_voices")
    eleven_by_lang = per_language(state.messages, "elevenlabs_voices")
    openai_by_lang = per_language(state.messages, "openai_voices")
    sarvam_default = state.messages.get("sarvam_speaker") or "priya"
    eleven_default = state.messages.get("elevenlabs_voice") or os.getenv("ELEVEN_VOICE_ID") or ""
    openai_default = state.messages.get("openai_voice") or "shimmer"
    code, vid = cartesia_voice(lang0, chosen)
    # speed 0.95: a touch unhurried for older callers; emotion and pauses come per sentence from the model's tags.
    cartesia_voices = [cartesia.TTS(api_key=k, model="sonic-3", language=code, voice=vid, sample_rate=24000, speed=0.95)
                       for k in keys.rotated("CARTESIA_API_KEY", m.get("cartesia_api_key"))]
    sarvam_voices = [sarvam.TTS(api_key=k, model="bulbul:v3", speaker=sarvam_by_lang.get(lang0, sarvam_default),
                                speech_sample_rate=24000) for k in sarvam_keys]
    openai_voices = [openai.TTS(model="gpt-4o-mini-tts", voice=openai_by_lang.get(lang0, openai_default), **openai_kw)]
    # ElevenLabs: only with a key (Settings or ELEVEN_API_KEY). The voice comes from Settings, else ELEVEN_VOICE_ID. No language is forced:
    # the multilingual models read the script they are given (Hindi, Tamil and others).
    eleven_voice = eleven_by_lang.get(lang0, eleven_default)
    eleven_key = keys.keys("ELEVEN_API_KEY", m.get("elevenlabs_api_key"))[:1]
    eleven_voices = [elevenlabs.TTS(api_key=eleven_key[0], voice_id=eleven_voice,
                                    model=m.get("elevenlabs_model") or "eleven_flash_v2_5",
                                    **({"base_url": os.environ["ELEVEN_BASE_URL"]} if os.getenv("ELEVEN_BASE_URL") else {}))
                     ] if eleven_key and eleven_voice else []
    tts_by_name = {"cartesia": cartesia_voices, "sarvam": sarvam_voices, "elevenlabs": eleven_voices, "openai": openai_voices}
    tts_names = provider_order(state.messages.get("tts_order"), tts_by_name, "cartesia,sarvam,elevenlabs,openai")
    voice_order = [tts_by_name[n] for n in tts_names]
    voices = [v for group in voice_order for v in group]
    # Emotion and pause tags only when Cartesia actually leads (other voices would read the tags aloud).
    leading = next(g for g in voice_order if g)
    state.expressive = leading is cartesia_voices and kind != "interpreter"
    log.info("voice setup: speech-to-text %s, voice %s", " > ".join(stt_names), " > ".join(tts_names))
    temperature = 0.3 if kind != "interpreter" else 0
    session = AgentSession(
        vad=vad,
        stt=lk_stt.FallbackAdapter(stts, vad=vad),
        llm=lk_llm.FallbackAdapter(
            [openai.LLM(model="gpt-4.1", temperature=temperature), openai.LLM(model="gpt-4.1-mini", temperature=temperature)],
            attempt_timeout=8.0,
        ),
        tts=lk_tts.FallbackAdapter(voices, sample_rate=24000),
        user_away_timeout=SILENCE_FIRST,
        # LiveKit Cloud's end-of-turn model (English and Hindi) waits while a caller pauses mid-sentence instead of
        # cutting in. Cloud only: if it is unreachable, turns end on the silence timer as before.
        turn_handling={"turn_detection": inference.TurnDetector(version="v1", local_fallback=False)},
    )
    telemetry.attach(session=session)

    @session.on("tool_execution_updated")
    def on_tool_execution(event) -> None:
        telemetry.emit("tool", jsonable(event))

    def on_llm_metrics(metrics) -> None:
        telemetry.emit("llm_usage", {"metrics": jsonable(metrics)})

    session.llm.on("metrics_collected", on_llm_metrics)

    @session.on("agent_state_changed")
    def on_agent_state_changed(event) -> None:
        telemetry.emit("agent_state", {"old_state": enum_value(event.old_state), "new_state": enum_value(event.new_state)})

    @session.on("metrics_collected")
    def on_metrics(event) -> None:
        telemetry.emit("metrics", {"metrics": jsonable(event.metrics)}, reliable=False)

    @session.on("session_usage_updated")
    def on_usage(event) -> None:
        telemetry.emit("usage", {"usage": jsonable(event.usage)})

    @session.on("overlapping_speech")
    def on_overlap(event) -> None:
        telemetry.emit("overlap", jsonable(event), reliable=False)

    @session.on("error")
    def on_agent_error(event) -> None:
        telemetry.emit("error", {"error": str(getattr(event, "error", event)), "source": type(getattr(event, "source", None)).__name__})

    telemetry.emit("session_started", {"room": ctx.room.name})

    phone_call = participant.kind == rtc.ParticipantKind.PARTICIPANT_KIND_SIP
    room_options = room_io.RoomOptions(audio_input=room_io.AudioInputOptions(
        # Background noise filter: the phone-tuned model for SIP callers, the general one for the browser.
        noise_cancellation=noise_cancellation.BVCTelephony() if phone_call else noise_cancellation.BVC(),
    ))

    def speak_in(lang: str) -> None:
        # Every provider moves to that language's voice, so whichever one is speaking sounds right.
        for v in sarvam_voices:
            v.update_options(target_language_code=f"{lang}-IN", speaker=sarvam_by_lang.get(lang, sarvam_default))
        code, vid = cartesia_voice(lang, chosen)
        for v in cartesia_voices:
            v.update_options(language=code, voice=vid)
        for v in eleven_voices:
            if eleven_by_lang.get(lang, eleven_default):
                v.update_options(voice_id=eleven_by_lang.get(lang, eleven_default))
        for v in openai_voices:
            v.update_options(voice=openai_by_lang.get(lang, openai_default))

    def interp_send(event: dict) -> None:
        """Interpreter page: one labelled line (Doctor / Patient said, or Veda's translation for one of them)."""
        task = asyncio.create_task(ctx.room.local_participant.send_text(json.dumps(event, ensure_ascii=False), topic="veda.interpreter"))
        _background.add(task)
        task.add_done_callback(_background.discard)

    @session.on("user_input_transcribed")
    def on_transcript(event: UserInputTranscribedEvent) -> None:
        telemetry.emit("transcript_partial", {
            "text": event.transcript,
            "is_final": event.is_final,
            "language": str(event.language) if event.language else None,
            "item_id": event.item_id,
        }, reliable=False)
        if any(c.isalnum() for c in event.transcript):
            heard["words_at"] = time.monotonic()  # real words, even partial ones: the unclear-audio check stands down
        if not event.is_final:
            return
        language = last_language(event.transcript, (event.language or "").split("-")[0])
        # Switch only on a real sentence (3+ words that are not just digits). Short answers carry no language:
        # a name written in Kannada script (ಉಷಾ), "ok", "haan" or a number must never move the whole call to a new language.
        if kind != "interpreter" and language != state.language and len([w for w in event.transcript.split() if not any(c.isdigit() for c in w)]) < 3:
            language = ""
        if language in SARVAM_LANGS:
            state.language = language
            if kind == "interpreter":
                a, b = state.interpreter_langs
                target = b if language == a else a
                speak_in(target)
            else:
                speak_in(language)
        state.copilot.add_line("user", event.transcript)
        if kind == "interpreter":
            # Who spoke: the doctor and the patient use different languages, so the detected language tells them
            # apart (more reliable on one shared device than voice-based diarisation). Unsure lines keep the last speaker.
            speaker = "doctor" if state.language == state.interpreter_langs[0] else "patient"
            interp_send({"kind": "said", "speaker": speaker, "text": event.transcript, "language": state.language})
        else:
            hit = redflags.find(event.transcript)
            if hit:
                log.warning("red-flag backstop fired: %s", hit)
                trigger_emergency(session, state, f"caller said: {hit}")

    @session.on("conversation_item_added")
    def on_item(event) -> None:
        item = event.item
        if getattr(item, "type", None) == "message":
            telemetry.emit("conversation", {
                "id": item.id,
                "role": item.role,
                "text": item.text_content or "",
                "interrupted": getattr(item, "interrupted", False),
                "metrics": jsonable(getattr(item, "metrics", {})),
            })
        elif getattr(item, "type", None) == "agent_handoff":
            telemetry.emit("handoff", {
                "old_agent_id": item.old_agent_id,
                "new_agent_id": item.new_agent_id,
            })
        if getattr(item, "role", None) == "assistant" and getattr(item, "text_content", None):
            state.copilot.add_line("assistant", clean(item.text_content))
            if kind == "interpreter":
                to = "patient" if state.language == state.interpreter_langs[0] else "doctor"
                interp_send({"kind": "translated", "speaker": to, "text": clean(item.text_content)})

    # Silence: after 10 s with no words, ask if the caller is there, up to 3 times, waiting 10 s, 8 s and then 5 s
    # after each ask. Any word from the caller starts over. Still silent: say goodbye by name and, on a phone call,
    # ring them straight back once (a follow-up is flagged for the team instead).
    silence: dict = {"task": None}

    def in_language(text: str) -> str:
        if state.language == "en":
            return f"Say only this, nothing added: {text}"
        return f"Say only this, in {LANGUAGE_NAMES.get(state.language, 'Hindi')} in its own script, same meaning, nothing added: {text}"

    async def check_in() -> None:
        for i, wait in enumerate(SILENCE_WAITS):
            ask = "Hello, are you there?" if i < 2 else "Hello? I still cannot hear you. Are you there?"
            await session.generate_reply(instructions=in_language(ask))
            await asyncio.sleep(wait)
        name = (state.copilot.details.get("full_name") or "").strip()
        hospital = state.messages.get("hospital_name", "the hospital")
        thanks = f"Thank you for calling {hospital}{', ' + name if name else ''}."
        callback_ok = kind in ("intake", "callback") and state.caller_phone and not silence_retry
        if callback_ok:
            text = f"{thanks} We could not hear you, so we will call you back on this number right away."
        elif kind == "followup":
            text = f"Thank you for your time{', ' + name if name else ''}. We could not hear you, so our team will call you back shortly."
            state.followup_result = {"outcome": "call_later", "summary": "Could not hear the patient after 3 check-ins; call again.", "needs_attention": True}
        else:
            text = f"{thanks} We could not hear you, so we are ending this call. Please call us again any time."
        state.copilot.set_flag(silent_hangup=True)
        await session.generate_reply(instructions=in_language(text), allow_interruptions=False)
        if callback_ok:
            await backend.post("/v1/telephony/silence-callback", {"phone": state.caller_phone, "name": name or None, "language": state.language})
        session.shutdown()

    heard = {"words_at": 0.0, "spoke_at": 0.0}

    async def check_unclear(spoke_at: float) -> None:
        """The caller spoke but no words came through: ask them to repeat; the third time in a row, reception."""
        await asyncio.sleep(UNCLEAR_WAIT)
        if heard["words_at"] >= spoke_at or state.is_transferred or not isinstance(session.current_agent, VedaAgent):
            return
        state.unclear += 1
        log.info("unclear audio: caller spoke but no words came through (%d in a row)", state.unclear)
        if state.copilot:
            state.copilot.add_line("user", "(unclear audio)")
        if state.unclear >= 3:
            hand_to_reception(session, state, "could not understand the caller after three tries (unclear audio or bad line)")
            return
        session.generate_reply(instructions=in_language(
            "Sorry, the line is not clear and I could not hear that properly. Could you please say it again, a little slowly?"))

    @session.on("user_state_changed")
    def on_user_state(event) -> None:
        telemetry.emit("user_state", {"old_state": enum_value(event.old_state), "new_state": enum_value(event.new_state)})
        if event.old_state == "speaking" and kind != "interpreter" and heard["spoke_at"] \
                and time.monotonic() - heard["spoke_at"] >= UNCLEAR_MIN_SPEECH:
            asyncio.create_task(check_unclear(heard["spoke_at"]))
        if event.new_state == "speaking":
            # Only while Veda is quiet: noise or Veda's own echo during her reply must not count as a try.
            heard["spoke_at"] = time.monotonic() if session.agent_state != "speaking" else 0.0
            if silence["task"] and not silence["task"].done():
                silence["task"].cancel()  # the caller is back: start the count again next time
            silence["task"] = None
            return
        if event.new_state != "away" or kind == "interpreter" or state.is_transferred or silence["task"]:
            return
        silence["task"] = asyncio.create_task(check_in())

    async def on_shutdown() -> None:
        state.copilot.details["spoken_language"] = state.language  # caller ID: a repeat caller is answered in it next time
        live_details = await state.copilot.close()
        lines = []
        for item in session.history.items:
            if item.type != "message" or item.role not in ("user", "assistant") or not item.text_content:
                continue
            start_ms = max(0, int((item.created_at - started.timestamp()) * 1000))
            lines.append({"role": item.role, "content": clean(item.text_content), "start_ms": start_ms})
        telemetry.emit("snapshot", telemetry.snapshot())
        telemetry.emit("session_ended", {"reason": "shutdown", "llm_cost": telemetry.llm_cost_summary()})
        await telemetry.close()
        await post_call({
            "room_name": ctx.room.name,
            "kind": kind,
            "caller_phone": state.caller_phone,
            "started_at": started.isoformat(),
            "ended_at": datetime.now(timezone.utc).isoformat(),
            "recording_url": recording_url,
            "is_urgent": state.is_urgent,
            "red_flag_reason": state.red_flag_reason,
            "is_transferred": state.is_transferred,
            "transfer_reason": state.transfer_reason,
            "live_details": live_details,
            "followup_id": state.followup.get("id"),
            "followup_result": state.followup_result,
            "transcript": lines,
        })
        if state.live_transfer:
            return  # caller and reception are still talking in this room
        try:
            await ctx.delete_room()
        except Exception as e:
            log.warning("delete room failed: %s", e)

    ctx.add_shutdown_callback(on_shutdown)
    setup_finalized = True
    session.on("close", lambda _ev: ctx.shutdown())

    m = state.messages

    async def greet(text: str, hinglish: bool = False) -> None:
        """Speak the opening line, in the language the patient used last time when it is not English."""
        if state.language == "en":
            await session.say(text, allow_interruptions=False)
            return
        speak_in(state.language)
        style = "simple Hinglish" if hinglish else LANGUAGE_NAMES.get(state.language, "Hindi") + " in its own script"
        session.generate_reply(instructions=f"Say only this, in {style}, same meaning, nothing added: {text}", allow_interruptions=False)

    # Veda switched off from the side menu: say so, then hand phone callers to reception (or ask them to call later).
    if m.get("service_status") == "off" and kind != "interpreter":
        await session.start(agent=IntakeAgent(state), room=ctx.room, room_options=room_options, record=False)
        if kind in ("intake", "callback") and phone_call and SIP_TRUNK_ID and RECEPTION_PHONE:
            state.is_transferred, state.transfer_reason = True, "Veda is switched off"
            await session.say(f"Namaste! Thank you for calling {m['hospital_name']}.", allow_interruptions=False)
            await warm_transfer(session, state)
        else:
            await session.say(f"Namaste! Thank you for calling {m['hospital_name']}. Our assistant is not taking calls right now. "
                              "Please call again a little later. Thank you.", allow_interruptions=False)
            session.shutdown()
        return
    if kind == "interpreter":
        await session.start(agent=InterpreterAgent(state), room=ctx.room, room_options=room_options, record=False)
        await session.say(f"Namaste. I am {m['bot_name']}, your interpreter. Please speak, one person at a time.", allow_interruptions=False)
    elif kind == "followup" and state.followup.get("kind") == "notice":
        n = state.followup.get("notice") or {}
        agent = CampaignAgent(state) if n.get("campaign") else ScheduleNoticeAgent(state)
        await session.start(agent=agent, room=ctx.room, room_options=room_options, record=False)
        name = state.followup.get("patient_name") or ""
        await greet(f"Namaste {name}! This is {m['bot_name']} from {m['hospital_name']}, {n.get('intro') or 'with an update about your appointment today'}. "
                    f"{n.get('update', '')} {n.get('ask', '')}")
    elif kind == "followup":
        await session.start(agent=FollowUpAgent(state), room=ctx.room, room_options=room_options, record=False)
        name = state.followup.get("patient_name") or ""
        if (state.followup.get("notice") or {}).get("ask_only"):
            await greet(f"Namaste {name}! This is {m['bot_name']} from {m['hospital_name']}, calling back about your recent visit. "
                        f"I have just one or two quick questions we did not cover last time. Is this a good time?")
        else:
            await greet(f"Namaste {name}! This is {m['bot_name']} from {m['hospital_name']}. "
                        f"I am calling to check how you are feeling after your recent visit. Is this a good time to talk for a minute?")
    else:
        await session.start(agent=IntakeAgent(state), room=ctx.room, room_options=room_options, record=False)
        greeting = m["greeting_message"]
        if state.returning and kind == "intake":
            greeting = returning_greeting(state.returning, m["bot_name"], m["hospital_name"])
        elif kind == "callback" and silence_retry:
            who = f" {meta['name']}" if meta.get("name") else ""
            greeting = (f"Namaste{who}! This is {m['bot_name']} from {m['hospital_name']}. We could not hear you on your last call, "
                        "so I am calling you back. How can I help you today?")
        elif kind == "callback":
            greeting = f"Namaste! You gave a missed call to {m['hospital_name']}, so I am calling you back. " + greeting.split("!", 1)[-1].strip()
        # A repeat caller is welcomed back in the language they spoke last time.
        await greet(greeting, hinglish=state.returning.get("language_style") == "mixed")


if __name__ == "__main__":
    missing = [k for k in REQUIRED if not os.getenv(k)]
    if missing and len(sys.argv) > 1 and sys.argv[1] in ("start", "dev"):
        idle_forever(missing)
    cli.run_app(server)
