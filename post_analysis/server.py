"""HTTP front for the analysis worker, for hosts without background workers (Render free tier).

GET  /health  -> 200
POST /run     -> analyses every pending call, then answers {"processed": n}. Needs "Authorization: Bearer $ANALYSIS_TOKEN".

The API calls /run when a call ends. That request also wakes this service if the host put it to sleep, and keeps it
awake while the work runs. A /run that arrives during a run does not start a second one: it makes the running loop
look again, so a call that ended a moment ago is never missed.
"""
import hmac
import json
import logging
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import worker

log = logging.getLogger("post_analysis.server")
_state = threading.Lock()
_running = False
_again = False


def drain() -> int | None:
    """Returns the number of calls processed, or None when another run is already active (it will pick up new work)."""
    global _running, _again
    with _state:
        if _running:
            _again = True
            return None
        _running = True
    processed = 0
    try:
        while True:
            while worker.run_once():
                processed += 1
            with _state:
                if not _again:
                    _running = False
                    return processed
                _again = False
    except BaseException:
        with _state:
            _running = False
        raise


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode()
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the caller gave up waiting; the work itself is already done

    def _authorised(self) -> bool:
        token = os.getenv("ANALYSIS_TOKEN", "")
        given = self.headers.get("Authorization", "").removeprefix("Bearer ").strip()
        return bool(token) and hmac.compare_digest(given, token)

    def do_GET(self):
        if self.path.split("?")[0] in ("/", "/health"):
            self._send(200, {"ok": True})
        else:
            self._send(404, {"error": "not found"})

    def do_HEAD(self):  # uptime monitors often probe with HEAD
        self.send_response(200)
        self.end_headers()

    def do_POST(self):
        if self.path.split("?")[0] != "/run":
            return self._send(404, {"error": "not found"})
        if not os.getenv("ANALYSIS_TOKEN") or not os.getenv("OPENAI_API_KEY"):
            return self._send(503, {"error": "ANALYSIS_TOKEN or OPENAI_API_KEY not set"})
        if not self._authorised():
            return self._send(401, {"error": "unauthorised"})
        try:
            processed = drain()
        except Exception as e:
            log.exception("run failed")
            return self._send(500, {"error": f"{type(e).__name__}: {e}"})
        if processed is None:
            return self._send(202, {"status": "already_running"})
        self._send(200, {"processed": processed})

    def log_message(self, fmt, *args):
        log.info("%s %s", self.address_string(), fmt % args)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    port = int(os.getenv("PORT", "8080"))
    log.info("analysis server listening on :%d", port)
    ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
