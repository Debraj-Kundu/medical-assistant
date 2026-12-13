"""Run: python test_spool.py"""
import asyncio
import json
import tempfile
from pathlib import Path

import spool


async def main() -> None:
    d = Path(tempfile.mkdtemp())
    spool.save({"room_name": "call-abc/1", "transcript": []}, d)
    spool.save({"room_name": "call-def", "transcript": []}, d)
    assert sorted(p.name for p in d.glob("*.json")) == ["call-abc_1.json", "call-def.json"]

    down = lambda _p: asyncio.sleep(0, result=False)
    assert await spool.flush(down, d) == 0
    assert json.loads((d / "call-def.json").read_text())["_tries"] == 1  # kept, try counted

    got = []
    async def up(p):
        got.append(p)
        return True
    assert await spool.flush(up, d) == 2
    assert not list(d.glob("*.json")) and all("_tries" not in p for p in got)

    spool.save({"room_name": "bad", "_tries": spool.MAX_TRIES - 1}, d)
    assert await spool.flush(down, d) == 0
    assert (d / "failed" / "bad.json").exists() and not list(d.glob("*.json"))
    print("spool ok")


asyncio.run(main())
