"""Re-check unanswered questions already saved, with the same AI screen new calls get.
Run once after changing the screen:  docker compose exec post_analysis .venv/bin/python rescreen.py"""
import asyncio
import json

from db import connect
from pipeline import screen_questions


async def main() -> None:
    with connect() as conn:
        rows = conn.execute(
            "SELECT id, unanswered_questions, coalesce(patient_details, ai_patient_details)->>'full_name' FROM call "
            "WHERE jsonb_typeof(unanswered_questions) = 'array' AND jsonb_array_length(unanswered_questions) > 0").fetchall()
    changed = 0
    for call_id, questions, name in rows:
        kept = await screen_questions(questions, [name])
        if kept != questions:
            changed += 1
            with connect() as conn:
                conn.execute("UPDATE call SET unanswered_questions = %s WHERE id = %s", (json.dumps(kept), call_id))
    print(f"checked {len(rows)} calls, changed {changed}")


if __name__ == "__main__":
    asyncio.run(main())
