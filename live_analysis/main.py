import asyncio
import json
import logging
import os
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import httpx
from livekit import api
from livekit.agents import AgentServer, AgentSession, JobContext, JobExecutorType, JobProcess, UserInputTranscribedEvent, cli
from livekit.plugins import openai, sarvam, silero

from agents import CallState, IntakeAgent
from telemetry import SUBSCRIBE_TOPIC, TelemetryPublisher, enum_value, jsonable

ROOT = Path(__file__).resolve().parent.parent
API_URL = os.getenv("API_URL", "http://localhost:4000")
AGENT_NAME = os.getenv("LIVEKIT_AGENT_NAME", "veda")
REQUIRED = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "OPENAI_API_KEY", "SARVAM_API_KEY"]
RECORDING = ["SUPABASE_URL", "SUPABASE_S3_ENDPOINT", "SUPABASE_S3_REGION", "SUPABASE_S3_ACCESS_KEY_ID",
             "SUPABASE_S3_SECRET_ACCESS_KEY", "SUPABASE_RECORDINGS_BUCKET"]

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


def load_knowledge_base() -> str:
    return "\n\n".join(p.read_text(encoding="utf-8") for p in sorted((ROOT / "knowledge_base").glob("*.md")))


async def load_messages() -> dict[str, str]:
    messages = json.loads((ROOT / "configurations" / "messages.json").read_text(encoding="utf-8"))
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            r = await client.get(f"{API_URL}/v1/configuration")
            r.raise_for_status()
            messages.update(r.json())
    except Exception as e:
        log.warning("configuration api unreachable, using defaults: %s", e)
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
    async with httpx.AsyncClient(timeout=30) as client:
        for attempt, delay in enumerate([*POST_RETRY_DELAYS, None]):
            try:
                (await client.post(f"{API_URL}/v1/calls/end", json=payload)).raise_for_status()
                return
            except Exception as e:
                log.warning("posting call failed (attempt %d): %s", attempt + 1, e)
                if delay is not None:
                    await asyncio.sleep(delay)
    log.error("call %s lost: api unreachable", payload["room_name"])


# Module level, not inside a function: LiveKit pickles these into its job processes.
def prewarm(proc: JobProcess) -> None:
    proc.userdata["vad"] = silero.VAD.load()


# No warm idle process: a second copy of the VAD model would push the 512 MB free instance out of memory.
# The job process starts when a call arrives. Long shutdown window: the call is posted to the API
# during shutdown, and that has to be allowed to retry while a sleeping API wakes up.
# Render's free instance has half a CPU, so loading the VAD model is slow: allow 60s for the warm process to start.
# load_threshold=inf: LiveKit's default (0.7) marks the worker unavailable on a small instance, so it gets no calls.
# One instance serves one caller at a time on the free tier, so refusing work by load does not help.
# THREAD: run each call in a thread of this process instead of a separate process. A separate process loads the
# whole voice stack again (about 150 MB each, plus helpers), which was pushing the 512 MB free instance over its limit.
server = AgentServer(
    setup_fnc=prewarm,
    job_executor_type=JobExecutorType.THREAD,
    num_idle_processes=0,
    port=HEALTH_PORT,
    shutdown_process_timeout=180.0,
    initialize_process_timeout=60.0,
    load_threshold=float("inf"),
)


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    await ctx.connect()
    started = datetime.now(timezone.utc)
    messages = await load_messages()
    state = CallState(messages=messages, knowledge_base=load_knowledge_base())

    recording_url = None
    try:
        recording_url = await start_recording(ctx)
    except Exception:
        log.exception("egress failed to start; call continues without a recording")

    voice = sarvam.TTS(model="bulbul:v3", speaker="priya", speech_sample_rate=24000)
    session = AgentSession(
        vad=ctx.proc.userdata["vad"],
        stt=sarvam.STT(model="saaras:v3", mode="transcribe", language="unknown"),
        llm=openai.LLM(model="gpt-4.1", temperature=0.3),
        tts=voice,
    )
    telemetry = TelemetryPublisher(ctx.room, ctx.room.name, state, session, started.timestamp())

    @ctx.room.on("data_received")
    def receive_dashboard_message(packet) -> None:
        if packet.topic != SUBSCRIBE_TOPIC or not packet.participant:
            return
        try:
            message = json.loads(packet.data.decode("utf-8"))
        except Exception:
            return
        identity = packet.participant.identity
        if message.get("type") == "subscribe" and identity.startswith("dashboard-"):
            telemetry.subscribe(identity)
        elif message.get("type") == "unsubscribe" and identity.startswith("dashboard-"):
            telemetry.unsubscribe(identity)

    @session.on("user_input_transcribed")
    def follow_language(event: UserInputTranscribedEvent) -> None:
        if event.is_final and event.language:
            language = event.language.split("-")[0]
            if language in {"en", "hi", "bn", "ta", "te", "gu", "kn", "ml", "mr", "pa", "od"}:
                voice.update_options(target_language_code=f"{language}-IN")
        telemetry.emit("transcript_partial", {
            "text": event.transcript,
            "is_final": event.is_final,
            "language": str(event.language) if event.language else None,
            "item_id": event.item_id,
        }, reliable=False)

    @session.on("conversation_item_added")
    def on_conversation_item(event) -> None:
        item = event.item
        if getattr(item, "type", None) == "message":
            telemetry.emit("conversation", {
                "id": item.id,
                "role": item.role,
                "text": item.text_content or "",
                "interrupted": item.interrupted,
                "metrics": jsonable(item.metrics),
            })
        elif getattr(item, "type", None) == "agent_handoff":
            telemetry.emit("handoff", {
                "old_agent_id": item.old_agent_id,
                "new_agent_id": item.new_agent_id,
            })

    @session.on("tool_execution_updated")
    def on_tool_execution(event) -> None:
        telemetry.emit("tool", jsonable(event))

    @session.on("agent_state_changed")
    def on_agent_state_changed(event) -> None:
        telemetry.emit("agent_state", {"old_state": enum_value(event.old_state), "new_state": enum_value(event.new_state)})

    @session.on("user_state_changed")
    def on_user_state_changed(event) -> None:
        telemetry.emit("user_state", {"old_state": enum_value(event.old_state), "new_state": enum_value(event.new_state)})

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

    async def on_shutdown() -> None:
        lines = []
        for item in session.history.items:
            if item.type != "message" or item.role not in ("user", "assistant") or not item.text_content:
                continue
            start_ms = max(0, int((item.created_at - started.timestamp()) * 1000))
            lines.append({"role": item.role, "content": item.text_content, "start_ms": start_ms})
        telemetry.emit("session_ended", {"reason": "shutdown"})
        await telemetry.close()
        await post_call({
            "room_name": ctx.room.name,
            "started_at": started.isoformat(),
            "ended_at": datetime.now(timezone.utc).isoformat(),
            "recording_url": recording_url,
            "is_urgent": state.is_urgent,
            "red_flag_reason": state.red_flag_reason,
            "is_transferred": state.is_transferred,
            "transfer_reason": state.transfer_reason,
            "transcript": lines,
        })
        try:
            await ctx.delete_room()
        except Exception as e:
            log.warning("delete room failed: %s", e)

    ctx.add_shutdown_callback(on_shutdown)
    session.on("close", lambda _ev: ctx.shutdown())

    await session.start(agent=IntakeAgent(state), room=ctx.room, record=False)
    await session.say(messages["greeting_message"], allow_interruptions=False)


if __name__ == "__main__":
    missing = [k for k in REQUIRED if not os.getenv(k)]
    if missing and len(sys.argv) > 1 and sys.argv[1] in ("start", "dev"):
        idle_forever(missing)
    cli.run_app(server)
