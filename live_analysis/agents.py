import asyncio
import re
import logging
import os
from dataclasses import dataclass, field
from typing import Literal

from livekit import api
from livekit.agents import Agent, AgentSession, RunContext, function_tool, get_job_context
from livekit.agents.llm import ChatContext, ChatMessage

import backend
import prompts
from live import LiveCopilot

log = logging.getLogger("live_analysis")

SIP_TRUNK_ID = os.getenv("SIP_OUTBOUND_TRUNK_ID", "")
RECEPTION_PHONE = os.getenv("RECEPTION_PHONE", "")

# Fixed lines, spoken without the LLM so they are never cut or reworded. Picked by the caller's language.
LINES = {
    "en": {
        "hold": "Please stay on the line. I am connecting you to our reception team now.",
        "no_answer": "Sorry, reception could not pick up right now. They will call you back on your number shortly. Thank you for calling.",
        "callback": "Our reception team will call you back on your number shortly. Thank you for calling.",
        "emergency": "",  # English uses the configured emergency_message
    },
    "hi": {
        "hold": "कृपया लाइन पर बने रहिए। मैं आपको अभी हमारी रिसेप्शन टीम से जोड़ रही हूँ।",
        "no_answer": "माफ़ कीजिए, रिसेप्शन अभी फ़ोन नहीं उठा पाया। वे जल्द ही आपके नंबर पर वापस कॉल करेंगे। कॉल करने के लिए धन्यवाद।",
        "callback": "हमारी रिसेप्शन टीम जल्द ही आपके नंबर पर वापस कॉल करेगी। कॉल करने के लिए धन्यवाद।",
        "emergency": "यह इमरजेंसी लगती है। कृपया अभी एम्बुलेंस के लिए 108 या 112 पर कॉल करें, या सबसे नज़दीकी इमरजेंसी विभाग जाएँ। मैं यह कॉल अभी बंद कर रही हूँ ताकि आप तुरंत मदद ले सकें।",
    },
}

LANGUAGE_NAMES = {
    "en": "English", "hi": "Hindi", "bn": "Bengali", "ta": "Tamil", "te": "Telugu", "gu": "Gujarati",
    "kn": "Kannada", "ml": "Malayalam", "mr": "Marathi", "pa": "Punjabi", "od": "Odia",
}


@dataclass
class CallState:
    messages: dict[str, str]
    knowledge_base: str
    today: str
    room: str
    kind: str = "intake"  # intake | callback | followup | interpreter
    caller_phone: str | None = None
    language: str = "en"
    copilot: LiveCopilot | None = None
    is_urgent: bool = False
    red_flag_reason: str | None = None
    is_transferred: bool = False
    transfer_reason: str | None = None
    live_transfer: bool = False
    followup: dict = field(default_factory=dict)
    followup_result: dict | None = None
    interpreter_langs: tuple[str, str] = ("en", "hi")
    agents_visited: list[str] = field(default_factory=list)
    returning: dict = field(default_factory=dict)  # caller ID: this number's calls in the last 7 days (API /v1/calls/recent)
    priority: str | None = None
    expressive: bool = False  # Cartesia leads the voice: the model may add emotion and pause tags (stripped from text)

    def line(self, key: str) -> str:
        return LINES.get(self.language, LINES["en"])[key] or LINES["en"][key]

    def emergency_text(self) -> str:
        return LINES.get(self.language, {}).get("emergency") or self.messages["emergency_message"]


VOICE_TAG = re.compile(r"<\s*/?\s*(?:emotion|break|speed|volume)\b[^>]*>|\[(?:laughter|laughs?)\]", re.I)


def clean(text: str) -> str:
    return re.sub(r"\s{2,}", " ", VOICE_TAG.sub("", text)).strip()


async def strip_voice_tags(text):
    """Remove voice tags from a text stream, holding back a tag that is split across chunks."""
    held = ""
    async for chunk in text:
        s = held + str(chunk)
        held = ""
        cut = max(s.rfind("<"), s.rfind("["))
        if cut != -1 and ">" not in s[cut:] and "]" not in s[cut:]:
            held, s = s[cut:], s[:cut]
        out = VOICE_TAG.sub("", s)
        if out:
            yield chunk if out == str(chunk) else out
    if held:
        yield VOICE_TAG.sub("", held)


# Unicode blocks of the Indian scripts Veda speaks. Devanagari is Hindi unless the detector said Marathi.
SCRIPTS = [(0x0900, 0x097F, "hi"), (0x0980, 0x09FF, "bn"), (0x0A00, 0x0A7F, "pa"), (0x0A80, 0x0AFF, "gu"), (0x0B00, 0x0B7F, "od"),
           (0x0B80, 0x0BFF, "ta"), (0x0C00, 0x0C7F, "te"), (0x0C80, 0x0CFF, "kn"), (0x0D00, 0x0D7F, "ml")]


def last_language(text: str, detected: str) -> str:
    """The language of the caller's LAST words. A caller who mixes ("... मुझे appointment चाहिए ... నాకు రేపు కావాలి")
    is answered in the language they ended in; the detector gives one label for the whole sentence."""
    for word in reversed(text.split()):
        for ch in word:
            for lo, hi, code in SCRIPTS:
                if lo <= ord(ch) <= hi:
                    return "mr" if code == "hi" and detected == "mr" else code
    return detected


def _shared(state: CallState) -> str:
    m = state.messages
    voice = prompts.SPEAKING + (prompts.EXPRESSIVE if state.expressive else "")
    return (prompts.IDENTITY + prompts.LANGUAGE + voice + prompts.SCOPE + prompts.EMERGENCY).format(today=state.today, **m)


def _hang_up_after_reply(ctx: RunContext) -> None:
    # The tool's spoken reply shares this speech handle, so the line plays fully before the session closes.
    ctx.speech_handle.add_done_callback(lambda _: ctx.session.shutdown())


class CoreAgent(Agent):
    """Tools every calling agent has: the emergency path and hanging up."""

    async def on_user_turn_completed(self, turn_ctx: ChatContext, new_message: ChatMessage) -> None:
        # Name the reply language every turn, so a caller who mixes languages is answered in the one they used last.
        name = LANGUAGE_NAMES.get(self.state.language)
        if name:
            turn_ctx.add_message(role="system", content=f"The caller's latest words were in {name}. Reply in {name}; "
                                 "if they mixed it with English, mix the same way.")

    def transcription_node(self, text, model_settings):
        # Voice tags (<emotion .../>, <break .../>) go to Cartesia but never into what the caller or staff read.
        return Agent.default.transcription_node(self, strip_voice_tags(text), model_settings)

    def __init__(self, state: CallState, instructions: str, chat_ctx=None, tools=None) -> None:
        state.agents_visited.append(type(self).__name__)
        self.state = state
        super().__init__(instructions=instructions, chat_ctx=chat_ctx, tools=tools or [])

    @function_tool
    async def flag_emergency(self, ctx: RunContext, reason: str) -> None:
        """Call immediately when the caller describes any emergency red flag. Ends the call after the emergency message.

        Args:
            reason: The red flag in a few English words, e.g. "chest pain spreading to left arm".
        """
        trigger_emergency(ctx.session, self.state, reason, interrupt=False)
        return None  # no model reply: the fixed emergency message is spoken instead


def trigger_emergency(session: AgentSession, state: CallState, reason: str, interrupt: bool = True) -> None:
    """Fixed, uninterruptible emergency message, then hang up. Used by the tool and by the keyword backstop."""
    if state.is_urgent:
        return
    state.is_urgent = True
    state.red_flag_reason = reason[:1000]
    if state.copilot:
        state.copilot.set_flag(urgent=True, red_flag=state.red_flag_reason)
    if interrupt:
        session.interrupt()
    session.say(state.emergency_text(), allow_interruptions=False).add_done_callback(
        lambda _: session.shutdown()
    )


ORDINAL = {2: "second", 3: "third", 4: "fourth", 5: "fifth"}


def returning_prompt(r: dict) -> str:
    p = r.get("patient") or {}
    relation = "" if p.get("is_self") is not False else f' (the caller\'s {p.get("relationship") or "family member"}, not the caller)'
    return prompts.RETURNING.format(
        calls=r.get("calls_this_week", 1), when=str(r.get("last_call_at", ""))[:10], name=p.get("full_name") or "unknown",
        relation=relation, dob=p.get("date_of_birth") or "unknown", gender=p.get("gender") or "unknown",
        issue=r.get("issue") or "not noted", language="Hinglish" if r.get("language_style") == "mixed" else LANGUAGE_NAMES.get(r.get("language") or "en", "English"), department=r.get("department") or "not noted", summary=r.get("summary") or "none",
    )


def returning_greeting(r: dict, bot: str, hospital: str) -> str:
    """'Namaste Ravi! Good to hear from you again ...' for a number that called in the last 7 days."""
    p = r.get("patient") or {}
    self_call = p.get("is_self") is not False
    name = f" {p['full_name'].split()[0]}" if self_call and p.get("full_name") else ""
    nth = ORDINAL.get(r.get("calls_this_week", 1) + 1, "another")
    issue = r.get("issue")
    # issue is a ready phrase from the API: "your knee pain", "the staff nurse job".
    if issue and not self_call and p.get("full_name") and issue.startswith("your "):
        issue = f"{p['full_name'].split()[0]}'s {issue[5:]}"
    about = f"about {issue} again" if issue else "about the same thing as last time"
    return (f"Namaste{name}! Good to hear from you again, this is {bot} from {hospital}. "
            f"This is your {nth} call this week. Are you calling {about}, or is it something else?")


def returning_tools(state: "CallState") -> list:
    """Tools a returning caller's call gets: priority booking and reusing the details already on file."""

    @function_tool
    async def mark_priority(context: RunContext, issue: str) -> str:
        """Call when a returning caller says they are calling again about the same issue as last time.

        Args:
            issue: The issue in a few English words, e.g. "knee pain".
        """
        state.priority = issue[:200]
        if state.copilot:
            nth = state.returning.get("calls_this_week", 1) + 1
            state.copilot.details["notes"] = f"PRIORITY: call {nth} this week about the same issue ({state.priority}). Book the next slot."
            state.copilot.set_flag(priority=state.priority)
        return "Marked as priority. Tell the caller you are booking the next available slot for them on priority."

    @function_tool
    async def use_details_on_file(context: RunContext) -> str:
        """Call when a returning caller says the new problem is for themselves, so their details need not be asked again."""
        p = state.returning.get("patient") or {}
        on_file = {k: p.get(k) for k in ("full_name", "date_of_birth", "gender") if p.get(k)}
        if state.copilot:
            state.copilot.details.update({**on_file, "is_self": True})
            state.copilot.set_flag(details_on_file=True)
        return f"Using the details on file ({', '.join(on_file) or 'none found'}). Now ask about the new problem."

    return [mark_priority, use_details_on_file]


class VedaAgent(CoreAgent):
    step = ""

    def __init__(self, state: CallState, chat_ctx=None) -> None:
        text = _shared(state) + prompts.INTAKE_RULES
        if state.caller_phone:
            text += prompts.CALLER_LINE.format(caller_phone=state.caller_phone)
        if state.kind == "callback":
            text += prompts.CALLBACK
        if state.returning:
            text += returning_prompt(state.returning)
        text += "\n" + self.step + prompts.KNOWLEDGE.format(knowledge_base=state.knowledge_base)
        super().__init__(state, text, chat_ctx, tools=returning_tools(state) if state.returning else None)

    async def on_enter(self) -> None:
        if len(self.state.agents_visited) > 1:
            self.session.generate_reply(instructions="Continue the conversation from where it is. Do not greet again.")

    def _handoff(self, cls: type["VedaAgent"]) -> "VedaAgent":
        return cls(self.state, chat_ctx=self.chat_ctx.copy(exclude_instructions=True, exclude_function_call=True))

    @function_tool
    async def transfer_to_reception(self, ctx: RunContext, reason: str) -> None:
        """Hand the caller to a human at reception. Say nothing yourself: this tool speaks and connects the call.

        Args:
            reason: Why, in a few English words, e.g. "asked for a person about an insurance claim".
        """
        s = self.state
        s.is_transferred = True
        s.transfer_reason = reason[:1000]
        if s.copilot:
            s.copilot.set_flag(transferred=True, transfer_reason=s.transfer_reason)
        session = ctx.session
        if not (SIP_TRUNK_ID and RECEPTION_PHONE):
            session.say(s.line("callback"), allow_interruptions=False).add_done_callback(lambda _: session.shutdown())
            return None
        asyncio.create_task(warm_transfer(session, s))
        return None

    @function_tool
    async def end_call(self, ctx: RunContext) -> str:
        """End the call once the caller has nothing else. Do not say goodbye before calling this."""
        _hang_up_after_reply(ctx)
        m = self.state.messages
        return f'Say exactly this, in the caller\'s language, and nothing else: "{m["submission_message"]} {m["closing_message"]}"'

    @function_tool
    async def lookup_patient(self, ctx: RunContext, mobile_number: str, date_of_birth: str) -> str:
        """Look up a returning patient's Veda record. Needs both the mobile number and the patient's date of birth.

        Args:
            mobile_number: The mobile number as digits.
            date_of_birth: The patient's date of birth as YYYY-MM-DD.
        """
        r = await backend.get("/v1/patients/verify", {"mobile": mobile_number, "dob": date_of_birth})
        if not r or not r.get("verified"):
            return "No verified record: treat this as a new patient and do not mention any past visit."
        visits = "; ".join(f'{v["date"]}: {v["what"]}' for v in r.get("visits", [])[:3]) or "no earlier visits on record"
        if self.state.copilot:
            self.state.copilot.set_flag(returning_patient=r.get("full_name") or True)
        return f'Verified returning patient {r.get("full_name")}. Recent visits: {visits}.'

    @function_tool
    async def share_records(self, ctx: RunContext, hospital_name: str, mobile_number: str) -> str:
        """Record the caller's spoken consent to share their Veda records with another hospital or doctor.
        Call only after the caller clearly said yes to sharing with that hospital.

        Args:
            hospital_name: The hospital or doctor the caller wants the records shared with.
            mobile_number: The patient's mobile number as digits.
        """
        r = await backend.post("/v1/patients/consent", {
            "mobile": mobile_number, "hospital": hospital_name, "via": "voice", "call_room": self.state.room,
            "full_name": (self.state.copilot.details.get("full_name") if self.state.copilot else None),
        })
        if not r or not r.get("ok"):
            return "Consent could not be saved. Tell the caller the hospital team will help with sharing on the call-back."
        if self.state.copilot:
            self.state.copilot.set_flag(consent_to=hospital_name)
        return f"Consent saved. Tell the caller their records can now be seen by {hospital_name}, and they can withdraw it any time."


async def warm_transfer(session: AgentSession, s: CallState) -> None:
    """Dial reception into this room, brief them aloud, then leave the caller and reception talking."""
    await session.say(s.line("hold"), allow_interruptions=False)
    ctx = get_job_context()
    try:
        await ctx.api.sip.create_sip_participant(api.CreateSIPParticipantRequest(
            room_name=ctx.room.name,
            sip_trunk_id=SIP_TRUNK_ID,
            sip_call_to=RECEPTION_PHONE,
            participant_identity="reception",
            participant_name="Reception",
            play_dialtone=True,
            wait_until_answered=True,
        ))
    except Exception as e:
        log.warning("warm transfer failed: %s", e)
        await session.say(s.line("no_answer"), allow_interruptions=False)
        session.shutdown()
        return
    d = s.copilot.details if s.copilot else {}
    who = d.get("full_name") or "a caller"
    mobile = f', mobile {" ".join(d["mobile_number"])}' if d.get("mobile_number") else ""
    await session.say(
        f"Hello, this is {s.messages['bot_name']} from {s.messages['hospital_name']}. "
        f"I have {who} on the line{mobile}, about {s.transfer_reason}. Connecting you now.",
        allow_interruptions=False,
    )
    s.live_transfer = True
    session.shutdown()


class IntakeAgent(VedaAgent):
    step = prompts.INTAKE

    @function_tool
    async def transfer_to_medical(self, ctx: RunContext):
        """Hand over to book a new doctor appointment."""
        return self._handoff(MedicalAgent)

    @function_tool
    async def transfer_to_admin(self, ctx: RunContext):
        """Hand over for reschedule, cancel, test prices, timings, jobs or other hospital questions."""
        return self._handoff(AdminAgent)


class MedicalAgent(VedaAgent):
    step = prompts.MEDICAL

    @function_tool
    async def transfer_to_admin(self, ctx: RunContext):
        """Hand over for reschedule, cancel, test prices, timings, jobs or other hospital questions."""
        return self._handoff(AdminAgent)


class AdminAgent(VedaAgent):
    step = prompts.ADMIN

    @function_tool
    async def transfer_to_medical(self, ctx: RunContext):
        """Hand over to book a new doctor appointment."""
        return self._handoff(MedicalAgent)


CHECK_QUESTIONS = {
    "feeling": "how they feel now compared with the visit",
    "medicines": "whether they are taking the medicines or following the doctor's advice",
    "new_problem": "whether they have any new problem",
    "doctor_questions": "whether they have any question for the doctor",
}


class FollowUpAgent(CoreAgent):
    """Calls a patient after their visit: how are they, are they taking the medicines, any red flags."""

    def __init__(self, state: CallState) -> None:
        f = state.followup
        ask_only = (f.get("notice") or {}).get("ask_only")
        args = {"patient_name": f.get("patient_name") or "the patient", "reason": f.get("reason") or "their recent visit"}
        if ask_only:
            missing = ", ".join(CHECK_QUESTIONS.get(k, k) for k in ask_only)
            text = _shared(state) + prompts.FOLLOWUP_MISSING.format(missing=missing, **args)
        else:
            text = _shared(state) + prompts.FOLLOWUP.format(**args)
        super().__init__(state, text)

    @function_tool
    async def record_followup(
        self,
        ctx: RunContext,
        outcome: Literal["recovering", "not_improving", "wrong_person", "call_later"],
        summary: str,
        wants_doctor_callback: bool,
        feeling: str | None = None,
        medicines: str | None = None,
        new_problem: str | None = None,
        doctor_questions: str | None = None,
    ) -> str:
        """Save the result of this follow-up call. Call once, before end_call.

        Args:
            outcome: recovering, not_improving, wrong_person or call_later.
            summary: Two short English sentences: how the patient is, medicines, any questions for the doctor, or when to call back.
            wants_doctor_callback: True if the patient is worse, not improving, or wants the hospital to arrange a review.
            feeling: How they feel compared with the visit, in a few English words ("better", "same, knee still hurts"). Empty if not answered.
            medicines: Whether they take the medicines or follow the advice ("yes", "stopped after 3 days"). Empty if not answered.
            new_problem: Any new problem in a few words, or "none". Empty if not asked or not answered.
            doctor_questions: Their questions for the doctor, or "none". Empty if not asked or not answered.
        """
        answers = {"feeling": feeling, "medicines": medicines, "new_problem": new_problem, "doctor_questions": doctor_questions}
        self.state.followup_result = {
            "outcome": outcome,
            "summary": summary[:1000],
            "needs_attention": wants_doctor_callback or outcome == "not_improving",
            "answers": {k: (v or "").strip()[:200] or None for k, v in answers.items()},
        }
        if self.state.copilot:
            self.state.copilot.set_flag(followup_outcome=outcome)
        return "Saved. Now call end_call."

    @function_tool
    async def end_call(self, ctx: RunContext) -> str:
        """End the follow-up call. Do not say goodbye before calling this."""
        _hang_up_after_reply(ctx)
        return f'Say exactly this, in the caller\'s language, and nothing else: "{self.state.messages["closing_message"]}"'


class ScheduleNoticeAgent(CoreAgent):
    """Tells a booked patient the doctor or service is late, not available, or the timing changed, and records what they want."""

    def __init__(self, state: CallState) -> None:
        f = state.followup
        n = f.get("notice") or {}
        text = _shared(state) + prompts.SCHEDULE_NOTICE.format(
            patient_name=f.get("patient_name") or "the patient", doctor=n.get("doctor") or "the doctor",
            update=n.get("update") or f.get("reason") or "", note=n.get("note") or "", ask=n.get("ask") or "",
        )
        super().__init__(state, text)

    @function_tool
    async def record_notice(
        self,
        ctx: RunContext,
        outcome: Literal["will_come", "reschedule", "cancel", "wrong_person", "call_later"],
        summary: str,
    ) -> str:
        """Save what the patient decided after hearing the schedule update. Call once, before end_call.

        Args:
            outcome: will_come, reschedule, cancel, wrong_person or call_later.
            summary: One or two short English sentences: what they decided, and the day and time they prefer if they want to move.
        """
        self.state.followup_result = {
            "outcome": outcome,
            "summary": summary[:1000],
            "needs_attention": outcome == "reschedule",
        }
        if self.state.copilot:
            self.state.copilot.set_flag(followup_outcome=outcome)
        return "Saved. Now call end_call."

    @function_tool
    async def end_call(self, ctx: RunContext) -> str:
        """End the call. Do not say goodbye before calling this."""
        _hang_up_after_reply(ctx)
        return f'Say exactly this, in the caller\'s language, and nothing else: "{self.state.messages["closing_message"]}"'


CAMPAIGNS: dict[str, dict] = {
    "reminder": {
        "title": "APPOINTMENT REMINDER CALL", "tag": "Appointment reminder",
        "outcomes": {"will_come": "they will come as booked", "reschedule": "they want another day or time (ask which suits them)",
                     "cancel": "they want to cancel", "call_later": "busy now, call again later"},
        "attention": {"reschedule", "cancel"},
    },
    "report": {
        "title": "REPORT READY CALL", "tag": "Report ready",
        "outcomes": {"will_collect": "they will come to collect it", "wants_doctor_call": "they want the doctor to call them about it",
                     "call_later": "busy now, call again later"},
        "attention": {"wants_doctor_call"},
    },
    "camp": {
        "title": "HEALTH CAMP INVITATION CALL", "tag": "Health camp",
        "outcomes": {"will_attend": "they will come (note how many people)", "not_interested": "they will not come",
                     "call_later": "busy now, call again later"},
        "attention": set(),
    },
}
CAMPAIGN_TAGS = {k: v["tag"] for k, v in CAMPAIGNS.items()}


class CampaignAgent(CoreAgent):
    """Outbound voice campaign to one patient: appointment reminder, report ready, or health camp invitation."""

    def __init__(self, state: CallState) -> None:
        f = state.followup
        n = f.get("notice") or {}
        self.campaign = CAMPAIGNS.get(n.get("campaign"), CAMPAIGNS["reminder"])
        outcomes = "\n".join(f'   - {why} -> outcome "{key}"' for key, why in self.campaign["outcomes"].items())
        text = _shared(state) + prompts.CAMPAIGN.format(
            title=self.campaign["title"], patient_name=f.get("patient_name") or "the patient",
            update=n.get("update") or f.get("reason") or "", ask=n.get("ask") or "", outcomes=outcomes,
        )
        super().__init__(state, text)

    @function_tool
    async def record_outcome(self, ctx: RunContext, outcome: str, summary: str) -> str:
        """Save the patient's answer. Call once, before end_call.

        Args:
            outcome: One of the outcomes listed in your task, or "wrong_person".
            summary: One or two short English sentences: their answer, and any day or time they prefer.
        """
        allowed = {*self.campaign["outcomes"], "wrong_person"}
        if outcome not in allowed:
            return f"Unknown outcome. Use one of: {', '.join(sorted(allowed))}."
        self.state.followup_result = {"outcome": outcome, "summary": summary[:1000], "needs_attention": outcome in self.campaign["attention"]}
        if self.state.copilot:
            self.state.copilot.set_flag(followup_outcome=outcome)
        return "Saved. Now call end_call."

    @function_tool
    async def end_call(self, ctx: RunContext) -> str:
        """End the call. Do not say goodbye before calling this."""
        _hang_up_after_reply(ctx)
        return f'Say exactly this, in the caller\'s language, and nothing else: "{self.state.messages["closing_message"]}"'


class InterpreterAgent(Agent):
    """Translates every turn into the other party's language. No tools, no scope rules: it only interprets."""

    def __init__(self, state: CallState) -> None:
        self.state = state
        a, b = state.interpreter_langs
        super().__init__(instructions=prompts.INTERPRETER.format(
            bot_name=state.messages["bot_name"], hospital_name=state.messages["hospital_name"],
            lang_a=LANGUAGE_NAMES.get(a, a), lang_b=LANGUAGE_NAMES.get(b, b),
        ))

    def target(self) -> str:
        a, b = self.state.interpreter_langs
        return b if self.state.language == a else a

    async def on_user_turn_completed(self, turn_ctx: ChatContext, new_message: ChatMessage) -> None:
        t = self.target()
        turn_ctx.add_message(role="system", content=f"Translate the next message into {LANGUAGE_NAMES.get(t, t)} only.")
