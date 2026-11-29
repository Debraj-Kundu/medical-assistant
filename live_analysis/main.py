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
from livekit.agents import AgentServer, AgentSession, JobContext, JobProcess, UserInputTranscribedEvent, cli
from livekit.plugins import openai, sarvam, silero

from agents import CallState, IntakeAgent

ROOT = Path(__file__).resolve().parent.parent
API_URL = os.getenv("API_URL", "http://localhost:4000")
AGENT_NAME = os.getenv("LIVEKIT_AGENT_NAME", "veda")
REQUIRED = ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "OPENAI_API_KEY", "SARVAM_API_KEY"]
RECORDING = ["SUPABASE_URL", "SUPABASE_S3_ENDPOINT", "SUPABASE_S3_REGION", "SUPABASE_S3_ACCESS_KEY_ID",
             "SUPABASE_S3_SECRET_ACCESS_KEY", "SUPABASE_RECORDINGS_BUCKET"]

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

    HTTPServer(("0.0.0.0", 8081), Health).serve_forever()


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


async def post_call(payload: dict) -> None:
    async with httpx.AsyncClient(timeout=10) as client:
        for attempt in range(3):
            try:
                (await client.post(f"{API_URL}/v1/calls/end", json=payload)).raise_for_status()
                return
            except Exception as e:
                log.warning("posting call failed (attempt %d): %s", attempt + 1, e)
                await asyncio.sleep(2 * (attempt + 1))
    log.error("call %s lost: api unreachable", payload["room_name"])


# Module level, not inside a function: LiveKit pickles these into its job processes.
def prewarm(proc: JobProcess) -> None:
    proc.userdata["vad"] = silero.VAD.load()


server = AgentServer(setup_fnc=prewarm)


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

    @session.on("user_input_transcribed")
    def follow_language(event: UserInputTranscribedEvent) -> None:
        if event.is_final and event.language:
            language = event.language.split("-")[0]
            if language in {"en", "hi", "bn", "ta", "te", "gu", "kn", "ml", "mr", "pa", "od"}:
                voice.update_options(target_language_code=f"{language}-IN")

    async def on_shutdown() -> None:
        lines = []
        for item in session.history.items:
            if item.type != "message" or item.role not in ("user", "assistant") or not item.text_content:
                continue
            start_ms = max(0, int((item.created_at - started.timestamp()) * 1000))
            lines.append({"role": item.role, "content": item.text_content, "start_ms": start_ms})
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
