import json
import logging
import os
from datetime import datetime, timedelta, timezone

from google.adk.agents import LlmAgent, ParallelAgent
from google.adk.models.lite_llm import LiteLlm
from google.adk.runners import Runner
from google.adk.sessions import InMemorySessionService
from google.genai import types

import prompts
from merge import finalise, keep_general, merge, unique_categories
from schemas import CATEGORY_FIELDS, Analysis, CallMeta, EnquiryDraft, Intents, Patient, QuestionScreen, Translation

log = logging.getLogger("post_analysis")
MODEL = os.getenv("ANALYSIS_MODEL", "openai/gpt-4.1")


def _agent(name: str, instruction: str, schema, key: str) -> LlmAgent:
    return LlmAgent(
        name=name,
        model=LiteLlm(model=MODEL),
        instruction=instruction,
        output_schema=schema,
        output_key=key,
        include_contents="none",
        disallow_transfer_to_parent=True,
        disallow_transfer_to_peers=True,
        generate_content_config=types.GenerateContentConfig(temperature=0),
    )


async def _run(agent, state: dict) -> dict:
    sessions = InMemorySessionService()
    session = await sessions.create_session(app_name="veda", user_id="worker", state=state)
    runner = Runner(app_name="veda", agent=agent, session_service=sessions)
    message = types.Content(role="user", parts=[types.Part(text="Analyse the call.")])
    async for _ in runner.run_async(user_id="worker", session_id=session.id, new_message=message):
        pass
    done = await sessions.get_session(app_name="veda", user_id="worker", session_id=session.id)
    return dict(done.state)


async def analyse(lines: list[dict]) -> dict:
    """translate -> parallel extractors (patient, call meta, intents) -> per-intent fillers -> headmaster."""
    if not any(l["role"] == "user" for l in lines):
        meta = {"summary": "The caller ended the call without saying anything.", "is_urgent": False, "unanswered_questions": []}
        return {**finalise(merge({}, meta, ["general_enquiry"], [{}]), None), "language": "en", "content_en": {}}
    transcript = "\n".join(f'{l["seq"]} | {l["role"]} | {l["content"]}' for l in lines)
    translation = (await _run(_agent("translator", prompts.TRANSLATE, Translation, "translation"), {"transcript": transcript}))["translation"]
    english = {t["seq"]: t["content_en"] for t in translation.get("lines", [])}
    speaker = {"user": "caller", "assistant": "bot"}
    transcript_en = "\n".join(f'{l["seq"]} | {speaker[l["role"]]} | {english.get(l["seq"], l["content"])}' for l in lines)
    # Weekday + ISO date in India time, so "next Monday" and OPD-day checks resolve correctly.
    now = datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)
    today = f"{now:%A}, {now.date().isoformat()}, time now {now:%H:%M} (India)"
    base = {"transcript_en": transcript_en, "today": today, "opd_rules": prompts.OPD_RULES}

    first = await _run(
        ParallelAgent(name="analysis", sub_agents=[
            _agent("patient_extractor", prompts.PATIENT, Patient, "patient"),
            _agent("call_meta_extractor", prompts.CALL_META, CallMeta, "call_meta"),
            _agent("intent_classifier", prompts.INTENTS, Intents, "intents"),
        ]),
        base,
    )
    categories = unique_categories(first.get("intents", {}).get("intents", []))

    fillers = [
        _agent(f"filler_{i}", prompts.FILLER.replace("{category}", c).replace("{fields}", ", ".join(CATEGORY_FIELDS[c])),
               EnquiryDraft, f"enquiry_{i}")
        for i, c in enumerate(categories)
    ]
    filled = await _run(ParallelAgent(name="fillers", sub_agents=fillers), base) if len(fillers) > 1 else await _run(fillers[0], base)
    draft = merge(first.get("patient", {}), first.get("call_meta", {}), categories,
                  [filled.get(f"enquiry_{i}", {}) for i in range(len(categories))])

    try:
        reviewed = (await _run(_agent("headmaster", prompts.HEADMASTER, Analysis, "final"),
                               {**base, "draft": json.dumps(draft, ensure_ascii=False)})).get("final")
    except Exception:
        log.exception("headmaster failed; keeping the first-pass analysis")
        reviewed = None
    result = finalise(draft, reviewed)
    result["unanswered_questions"] = await screen_questions(
        result.get("unanswered_questions") or [], [(result.get("patient") or {}).get("full_name")])
    result["language"] = translation.get("language", "en")
    result["content_en"] = english
    return result


async def screen_questions(questions: list[str], names: list | None = None) -> list[str]:
    """AI check that only general hospital questions reach Teach Veda; hard rules run after it, and alone if it fails."""
    questions = [q for q in questions if isinstance(q, str) and q.strip()]
    if not questions:
        return []
    names = [n for n in (names or []) if n]
    try:
        state = await _run(_agent("question_screener", prompts.SCREEN_QUESTIONS, QuestionScreen, "screen"),
                           {"questions": json.dumps(questions, ensure_ascii=False)})
        screen = state.get("screen")
    except Exception:
        log.exception("question screener failed; only the hard rules apply")
        screen = None
    return keep_general(questions, screen, names)
