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


# Keep one prewarmed process available so the worker can accept a call without loading
# the voice stack in the registration/heartbeat process. The count is configurable for
# constrained deployments; production should use at least one idle process.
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
    await ctx.connect()
    started = datetime.now(timezone.utc)
    log.info("agent connected to room %s", ctx.room.name)
    messages = await load_messages()
    state = CallState(messages=messages, knowledge_base=await asyncio.to_thread(load_knowledge_base))

    voice = sarvam.TTS(model="bulbul:v3", speaker="priya", speech_sample_rate=24000)
    session = AgentSession(
        vad=ctx.proc.userdata["vad"],
        stt=sarvam.STT(model="saaras:v3", mode="transcribe", language="unknown"),
        llm=openai.LLM(model="gpt-4.1", temperature=0.3),
        tts=voice,
    )
    telemetry = TelemetryPublisher(
        ctx.room,
        ctx.room.name,
        state,
        session,
        started.timestamp(),
        TELEMETRY_URL,
        TELEMETRY_SHARED_SECRET,
    )

    recording_url: str | None = None

    async def record_in_background() -> None:
        nonlocal recording_url
        try:
            recording_url = await start_recording(ctx)
            if recording_url:
                log.info("recording started for room %s", ctx.room.name)
        except Exception:
            log.exception("egress failed to start; call continues without a recording")

    # Recording is auxiliary work. Starting it after telemetry/session setup keeps room
    # observability and the first voice turn out of the recording service's critical path.
    recording_task = asyncio.create_task(record_in_background())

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

    def on_llm_metrics(metrics) -> None:
        telemetry.emit("llm_usage", {"metrics": jsonable(metrics)})

    session.llm.on("metrics_collected", on_llm_metrics)

    @session.on("agent_state_changed")
    def on_agent_state_changed(event) -> None:
        telemetry.emit("agent_state", {"old_state": enum_value(event.old_state), "new_state": enum_value(event.new_state)})

    @session.on("user_state_changed")
    def on_user_state_changed(event) -> None:
        telemetry.emit("user_state", {"old_state": enum_value(event.old_state), "new_state": enum_value(event.new_state)})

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

    async def on_shutdown() -> None:
        try:
            await asyncio.wait_for(asyncio.shield(recording_task), timeout=3)
        except (asyncio.TimeoutError, asyncio.CancelledError):
            pass
        lines = []
        for item in session.history.items:
            if item.type != "message" or item.role not in ("user", "assistant") or not item.text_content:
                continue
            start_ms = max(0, int((item.created_at - started.timestamp()) * 1000))
            lines.append({"role": item.role, "content": item.text_content, "start_ms": start_ms})
        telemetry.emit("snapshot", telemetry.snapshot())
        telemetry.emit("session_ended", {"reason": "shutdown", "llm_cost": telemetry.llm_cost_summary()})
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
