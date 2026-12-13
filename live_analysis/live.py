"""Live copilot: a background extractor fills the staff screen while the caller talks.

It runs beside the conversation (never in the reply path), so it adds no latency to the call.
"""

import asyncio
import json
import logging
import os

from openai import AsyncOpenAI

import backend

log = logging.getLogger("live_analysis")
MODEL = os.getenv("LIVE_EXTRACT_MODEL", "gpt-4.1-mini")

PROMPT = """\
You fill a hospital front-desk form live from a voice call transcript (English, Hindi or Hinglish). Today is {today}.
Return JSON with these keys, in English, null when not said yet. Never guess.
full_name, mobile_number (digits as said), date_of_birth (YYYY-MM-DD or null), age, gender, height_cm (number; convert feet/inches, null if not known), weight_kg (number; convert pounds, null if not known), is_self (true/false/null), relationship,
intents (list from: book_appointment, reschedule_appointment, cancel_appointment, test_prices, hospital_timings, jobs, general_enquiry, follow_up),
symptoms, duration, department_or_doctor, preferred_date (YYYY-MM-DD), preferred_time (HH:MM 24h; for "earliest" use the day and time
the assistant offered), branch_state (from the city if only a city is said: Delhi -> Delhi, Bengaluru -> Karnataka), branch_city,
red_flag (short text or null), notes (one short line: what the caller wants right now)."""


class LiveCopilot:
    def __init__(self, room: str, kind: str, today: str, caller_phone: str | None) -> None:
        self.room = room
        self.kind = kind
        self.today = today
        self.details: dict = {"mobile_number": caller_phone} if caller_phone else {}
        self.lines: list[dict] = []
        self.flags: dict = {}
        self._task: asyncio.Task | None = None
        self._client = AsyncOpenAI() if os.getenv("OPENAI_API_KEY") else None

    def add_line(self, role: str, text: str) -> None:
        self.lines.append({"role": role, "text": text})
        if role == "user":
            self._schedule()
        else:
            self._publish_soon()

    def set_flag(self, **flags) -> None:
        self.flags.update(flags)
        self._publish_soon()

    def _schedule(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
        self._task = asyncio.create_task(self._extract())

    def _publish_soon(self) -> None:
        asyncio.create_task(self.publish())

    async def _extract(self) -> None:
        if not self._client:
            return await self.publish()
        transcript = "\n".join(f'{l["role"]}: {l["text"]}' for l in self.lines[-40:])
        try:
            r = await self._client.chat.completions.create(
                model=MODEL,
                temperature=0,
                response_format={"type": "json_object"},
                messages=[{"role": "system", "content": PROMPT.format(today=self.today)}, {"role": "user", "content": transcript}],
                timeout=8,
            )
            found = json.loads(r.choices[0].message.content or "{}")
            # Keep earlier values when the latest pass returns null for them.
            self.details.update({k: v for k, v in found.items() if v not in (None, "", [])})
        except asyncio.CancelledError:
            raise
        except Exception as e:
            log.warning("live extraction failed: %s", e)
        await self.publish()

    async def publish(self, ended: bool = False) -> None:
        await backend.post(f"/v1/live/{self.room}", {
            "kind": self.kind,
            "details": self.details,
            "lines": self.lines[-12:],
            "flags": self.flags,
            "ended": ended,
        }, timeout=2)

    async def close(self) -> dict:
        if self._task and not self._task.done():
            try:
                await asyncio.wait_for(self._task, timeout=6)
            except Exception:
                pass
        await self.publish(ended=True)
        return self.details
