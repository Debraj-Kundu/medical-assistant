import asyncio
import logging
import os
import time

import db

POLL_SECONDS = float(os.getenv("POLL_SECONDS", "3"))
log = logging.getLogger("post_analysis")


def run_once() -> bool:
    """Claims and analyses one call. Returns False when there was nothing to do."""
    claimed = db.claim()
    if not claimed:
        return False
    call_id, attempts = claimed
    if attempts > db.MAX_ATTEMPTS:
        db.fail(call_id, "worker stopped mid-analysis too many times")
        return True
    log.info("analysing call %s (attempt %d)", call_id, attempts)
    try:
        from pipeline import analyse

        lines = db.load_conversation(call_id)
        db.save(call_id, asyncio.run(analyse(lines)))
        log.info("call %s done", call_id)
    except Exception as e:
        log.exception("call %s failed", call_id)
        db.fail(call_id, f"{type(e).__name__}: {e}")
    return True


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if not os.getenv("OPENAI_API_KEY"):
        log.warning("OPENAI_API_KEY not set, worker idle")
        while True:
            time.sleep(3600)
    log.info("worker started, polling every %ss", POLL_SECONDS)
    down = 0
    while True:
        try:
            if not run_once():
                time.sleep(POLL_SECONDS)
            down = 0
        except Exception as e:
            # Back off while the database is unreachable (5 s, 10 s, 20 s ... up to 60 s) instead of hammering it.
            wait = min(60, 5 * 2 ** min(down, 4))
            down += 1
            log.warning("database not ready (%s); retrying in %ss", e, wait)
            time.sleep(wait)


if __name__ == "__main__":
    main()
