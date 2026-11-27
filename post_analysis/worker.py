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
    while True:
        try:
            if not run_once():
                time.sleep(POLL_SECONDS)
        except Exception as e:
            log.warning("database not ready: %s", e)
            time.sleep(5)


if __name__ == "__main__":
    main()
