"""Round robin over several API keys for one provider.

Put several keys in one variable, comma separated: SARVAM_API_KEY=key1,key2,key3. Each new call starts on the next
key in turn. The other keys follow it as backups, so a key that fails (out of credit, rate limited) does not drop
the call. The turn counter is a small file shared by all agent processes in the container.
"""
import fcntl
import logging
import os
from pathlib import Path

log = logging.getLogger("live_analysis")
STATE_DIR = Path(os.getenv("KEYS_STATE_DIR", "/tmp"))


def keys(name: str, saved: str | None = None) -> list[str]:
    """Keys from Settings > Voice when saved there, else from the environment variable."""
    return [k.strip() for k in (saved or os.getenv(name, "")).split(",") if k.strip()]


def _next_turn(name: str) -> int:
    path = STATE_DIR / f"rr-{name.lower()}"
    try:
        with open(path, "a+") as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            f.seek(0)
            n = int(f.read().strip() or 0)
            f.seek(0)
            f.truncate()
            f.write(str(n + 1))
            return n
    except Exception as e:  # never block a call on the counter
        log.warning("key counter for %s unavailable: %s", name, e)
        return int.from_bytes(os.urandom(2), "big")


def rotated(name: str, saved: str | None = None) -> list[str]:
    """All keys for `name`, starting with the one whose turn it is."""
    ks = keys(name, saved)
    if len(ks) < 2:
        return ks
    i = _next_turn(name) % len(ks)
    log.info("%s: using key %d of %d", name, i + 1, len(ks))
    return ks[i:] + ks[:i]
