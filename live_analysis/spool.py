"""Calls the API could not take are kept on disk and sent again later, so a finished call is never lost.

Each call is one JSON file named after its room. The API's /v1/calls/end ignores a room it already has,
so sending a file twice is harmless. A file is claimed by renaming it, so two agent processes never
send the same one at once. After MAX_TRIES failed sends a file moves to failed/ for a person to look at.
"""
import json
import logging
import os
from pathlib import Path
from typing import Awaitable, Callable

log = logging.getLogger("live_analysis")
SPOOL = Path(os.getenv("SPOOL_DIR", "/app/spool"))
MAX_TRIES = 50


def _safe(room: str) -> str:
    return "".join(c if c.isalnum() or c in "-_" else "_" for c in room)[:120]


def save(payload: dict, spool: Path = SPOOL) -> Path | None:
    try:
        spool.mkdir(parents=True, exist_ok=True)
        path = spool / f"{_safe(payload['room_name'])}.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps({**payload, "_tries": payload.get("_tries", 0)}, ensure_ascii=False))
        tmp.replace(path)
        log.warning("call %s saved to the spool; it will be sent when the API is back", payload["room_name"])
        return path
    except Exception:
        log.exception("could not spool call %s", payload.get("room_name"))
        return None


async def flush(send: Callable[[dict], Awaitable[bool]], spool: Path = SPOOL) -> int:
    """Send every spooled call once. Returns how many were delivered."""
    if not spool.is_dir():
        return 0
    sent = 0
    for path in sorted(spool.glob("*.json")):
        claimed = path.with_suffix(f".sending-{os.getpid()}")
        try:
            path.replace(claimed)
        except OSError:
            continue  # another process took it
        try:
            payload = json.loads(claimed.read_text())
        except Exception:
            (spool / "failed").mkdir(exist_ok=True)
            claimed.replace(spool / "failed" / path.name)
            continue
        tries = payload.pop("_tries", 0) + 1
        if await send(payload):
            claimed.unlink(missing_ok=True)
            sent += 1
            log.info("spooled call %s delivered", payload.get("room_name"))
        elif tries >= MAX_TRIES:
            (spool / "failed").mkdir(exist_ok=True)
            claimed.replace(spool / "failed" / path.name)
            log.error("spooled call %s gave up after %d tries", payload.get("room_name"), tries)
        else:
            claimed.write_text(json.dumps({**payload, "_tries": tries}, ensure_ascii=False))
            claimed.replace(path)
    return sent
