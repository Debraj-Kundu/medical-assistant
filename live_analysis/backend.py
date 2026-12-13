import logging
import os

import httpx

API_URL = os.getenv("API_URL", "http://localhost:4000")
# Shared with the API: its agent-only routes (saving a call, live updates, patient checks) require it.
HEADERS = {"x-agent-key": os.environ["AGENT_API_KEY"]} if os.getenv("AGENT_API_KEY") else {}
log = logging.getLogger("live_analysis")


async def get(path: str, params: dict | None = None, timeout: float = 4) -> dict | list | None:
    try:
        async with httpx.AsyncClient(timeout=timeout, headers=HEADERS) as client:
            r = await client.get(f"{API_URL}{path}", params=params)
            r.raise_for_status()
            return r.json()
    except Exception as e:
        log.warning("GET %s failed: %s", path, e)
        return None


async def post(path: str, body: dict, timeout: float = 4) -> dict | None:
    try:
        async with httpx.AsyncClient(timeout=timeout, headers=HEADERS) as client:
            r = await client.post(f"{API_URL}{path}", json=body)
            r.raise_for_status()
            return r.json() if r.content else {}
    except Exception as e:
        log.warning("POST %s failed: %s", path, e)
        return None
