import asyncio
import re
import logging
import os
from dataclasses import dataclass, field
from typing import Literal

from livekit import api
from difflib import SequenceMatcher
import unicodedata

from livekit.agents import Agent, AgentSession, RunContext, StopResponse, function_tool, get_job_context
from livekit.agents.llm import ChatContext, ChatMessage

import backend
import prompts
import triage
from live import LiveCopilot

log = logging.getLogger("live_analysis")

SIP_TRUNK_ID = os.getenv("SIP_OUTBOUND_TRUNK_ID", "")
RECEPTION_PHONE = os.getenv("RECEPTION_PHONE", "")

# Fixed lines, spoken without the LLM so they are never cut or reworded. Picked by the caller's language.
LINES = {
    "en": {
        "hold": "I am connecting you to our reception team now. The lines may be busy, so you might have to wait in the queue for a little while. Please stay on the line.",
        "no_answer": "Sorry, reception could not pick up right now. They will call you back on your number shortly. Thank you for calling.",
        "callback": "Our reception team will call you back on your number shortly. Thank you for calling.",
        "emergency": "",  # English uses the configured emergency_message
    },
    "hi": {
        "hold": "मैं आपको अभी हमारी रिसेप्शन टीम से जोड़ रही हूँ। लाइनें व्यस्त हो सकती हैं, इसलिए आपको थोड़ी देर कतार में इंतज़ार करना पड़ सकता है। कृपया लाइन पर बने रहिए।",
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
    stuck: int = 0  # how many replies in a row repeated the previous question
    unclear: int = 0  # times Veda could not understand the caller (note_unclear)
    looked_up: tuple | None = None  # the (mobile, dob) last looked up
    unclear_now: bool = False  # note_unclear was called while answering the latest turn
    replied_in: str = ""  # the language Veda was last told to reply in
    opened_in: str = "en"  # the language of the greeting (set in main before the call starts)
    digits: str = ""  # a mobile number the caller is giving in parts ("98853" ... "87136")
    digit_wait: asyncio.Task | None = None

    def line(self, key: str) -> str:
        return LINES.get(self.language, LINES["en"])[key] or LINES["en"][key]

    def emergency_text(self) -> str:
        return LINES.get(self.language, {}).get("emergency") or self.messages["emergency_message"]


VOICE_TAG = re.compile(r"<\s*/?\s*(?:emotion|break|speed|volume)\b[^>]*>|\[(?:laughter|laughs?)\]", re.I)


def clean(text: str) -> str:
    return re.sub(r"\s{2,}", " ", VOICE_TAG.sub("", text)).strip()


NO_CARTESIA = {"od"}  # languages Cartesia sonic-3 rejects (checked against its API); Sarvam speaks these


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


NUMBER_WORDS = re.compile(r"number|mobile|phone|contact|नंबर|नम्बर|मोबाइल|फ़ोन|फोन|నంబర్|నెంబర్|మొబైల్|ನಂಬರ್|ಮೊಬೈಲ್|நம்பர்|எண்|"
                          r"மொபைல்|নম্বর|মোবাইল|નંબર|મોબાઇલ|ਨੰਬਰ|ਮੋਬਾਈਲ|നമ്പർ|മൊബൈൽ|ନମ୍ବର|ମୋବାଇଲ|نمبر|موبائل", re.I)


# A question that also asks a date or an age: its digits may be a date ("15 3 1985"), so they are never held as half a number.
DATE_WORDS = re.compile(r"birth|date|age\b|year|जन्म|उम्र|तारीख|తేది|పుట్టిన|వయస్సు|ಜನ್ಮ|ವಯಸ್ಸು|பிறந்த|வயது|জন্ম|বয়স|જન્મ|ઉંમર|"
                        r"ਜਨਮ|ਉਮਰ|ജനന|വയസ്സ്|ଜନ୍ମ|ବୟସ|پیدائش|عمر", re.I)


def last_language(text: str, detected: str) -> str:
    """The language of the caller's LAST words. A caller who mixes ("... मुझे appointment चाहिए ... నాకు రేపు కావాలి")
    is answered in the language they ended in; the detector gives one label for the whole sentence."""
    for word in reversed(text.split()):
        for ch in word:
            for lo, hi, code in SCRIPTS:
                if lo <= ord(ch) <= hi:
                    return "mr" if code == "hi" and detected == "mr" else code
    return detected


def language_line(lang: str) -> str:
    name = LANGUAGE_NAMES.get(lang, "English")
    return (f"\n\n# CURRENT LANGUAGE: {name.upper()}\nThe caller is now speaking {name}. Every reply must be in {name}"
            f"{' (in its own script; keep common English words like appointment or doctor if the caller uses them)' if lang != 'en' else ''}."
            " Only a full sentence in another language changes this; a name, a number or one word does not.")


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
        """Guards that run before every reply, in code, so no prompt wording can make Veda loop."""
        s = self.state
        # note_unclear counts tries IN A ROW: a turn Veda understood resets it, so a caller who was unclear early on and
        # then finished normally is thanked and ended, not sent to reception.
        if not s.unclear_now:
            s.unclear = 0
        s.unclear_now = False
        if s.digit_wait:
            s.digit_wait.cancel()
            s.digit_wait = None
        text = new_message.text_content or ""
        said = [m.text_content or "" for m in turn_ctx.items if getattr(m, "role", "") == "assistant"]

        # 1. A mobile number given in parts: stay quiet and keep listening until 10 digits, so Veda never
        #    talks over the second half or reads back half a number.
        digits = "".join(str(unicodedata.digit(c)) for c in text if unicodedata.digit(c, None) is not None)
        words = [w for w in re.split(r"[\s,.\-]+", text) if w and not any(unicodedata.digit(c, None) is not None for c in w)]
        asked_number = bool(said) and NUMBER_WORDS.search(said[-1] or "") and not DATE_WORDS.search(said[-1] or "")
        if digits and len(words) <= 4 and (s.digits or (asked_number and len(digits) >= 3)):
            s.digits += digits
            if len(s.digits) < 10:
                s.digit_wait = asyncio.create_task(self._number_pause())
                raise StopResponse()
            turn_ctx.add_message(role="system", content=f"The caller gave the mobile number in parts: {' '.join(s.digits)}. "
                                 "Read it back once, digit by digit, and ask if it is correct.")
            s.digits = ""
        else:
            s.digits = ""

        # 2. The same question twice in a row: never a third time. Three times stuck: a person takes over.
        if len(said) >= 2 and said[-1] and SequenceMatcher(None, said[-1].lower(), said[-2].lower()).ratio() > 0.7:
            s.stuck += 1
        else:
            s.stuck = 0
        if s.stuck >= 2 and isinstance(self, VedaAgent):
            turn_ctx.add_message(role="system", content="You have failed to understand the caller three times. Call transfer_to_reception "
                                 "now with the reason 'could not understand the caller'. Do not end the call.")
        elif s.stuck == 1:
            turn_ctx.add_message(role="system", content="You have now asked this twice. Do NOT ask it again. Take whatever the caller "
                                 "said as the answer (or note 'not given' for the hospital team to confirm on the call-back) and go to the next step.")

        # 3. Reply language: told only when it changes, so it cannot flip back and forth.
        # Every turn (handovers drop earlier notes); a switch needs a real sentence (main.on_transcript), so this cannot flip-flop.
        name = LANGUAGE_NAMES.get(s.language)
        if not s.replied_in:
            s.replied_in = s.opened_in  # the language Veda greeted in; a first sentence in another language is a switch
        if name and s.language != s.replied_in:
            s.replied_in = s.language
            # Into the instructions themselves: GPT-4.1 gives a note in the middle of the chat too little weight.
            await self.update_instructions(self._base_instructions + language_line(s.language))
            turn_ctx.add_message(role="system", content=f"The caller has switched to {name}. Reply in {name} from now on. "
                                 "Carry on from the same step; do not restart or repeat questions.")

    async def _number_pause(self) -> None:
        # The caller stopped part-way through the number: ask only for the rest.
        await asyncio.sleep(3.5)
        got, self.state.digits = self.state.digits, ""
        self.state.digit_wait = None
        self.session.generate_reply(instructions=f"The caller has said these digits so far: {' '.join(got)} ({len(got)} digits). "
                                    "An Indian mobile number has 10. Ask only for the remaining digits, briefly.")

    def tts_node(self, text, model_settings):
        # Cartesia has no Odia, so Sarvam speaks it: Sarvam would read voice tags aloud, so they go before the voice.
        if self.state.language in NO_CARTESIA:
            text = strip_voice_tags(text)
        return Agent.default.tts_node(self, text, model_settings)

    def transcription_node(self, text, model_settings):
        # Voice tags (<emotion .../>, <break .../>) go to Cartesia but never into what the caller or staff read.
        return Agent.default.transcription_node(self, strip_voice_tags(text), model_settings)

    def __init__(self, state: CallState, instructions: str, chat_ctx=None, tools=None) -> None:
        state.agents_visited.append(type(self).__name__)
        self.state = state
        self._base_instructions = instructions
        if state.replied_in and state.kind != "interpreter":  # a desk taking over mid-call starts in the caller's current language
            instructions += language_line(state.language)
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
    issue = (r.get("issue") or "").split(",")[0].strip() or None  # "your severe back pain, stiffness, ..." -> "your severe back pain"
    # issue is a ready phrase from the API: "your knee pain", "the staff nurse job".
    if issue and not self_call and p.get("full_name") and issue.startswith("your "):
        issue = f"{p['full_name'].split()[0]}'s {issue[5:]}"
    about = f"about {issue} again" if issue else "about the same thing as last time"
    return (f"Namaste{name}! Good to hear from you again, this is {bot} from {hospital}. "
            f"{f'This is your {nth} call this week. ' if nth != 'another' else 'You have called a few times this week. '}"
            f"Are you calling {about}, or is it something else?")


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
        text += "\n" + self.step + prompts.KNOWLEDGE.format(knowledge_base=state.knowledge_base) + prompts.REMINDER
        super().__init__(state, text, chat_ctx, tools=returning_tools(state) if state.returning else None)

    async def on_enter(self) -> None:
        if len(self.state.agents_visited) > 1:
            self.session.generate_reply(instructions="Continue the conversation from where it is. Do not greet again.")

    def _handoff(self, cls: type["VedaAgent"]):
        if isinstance(self, cls):  # already in this step: handing off to itself would restart it (a loop)
            return "You are already handling this. Carry on with the next question; do not repeat the last one."
        if len(self.state.agents_visited) >= 8:  # desks passing the caller back and forth: stop it
            return "Do not hand over again. Handle the request here as best you can, or call transfer_to_reception."
        return cls(self.state, chat_ctx=self.chat_ctx.copy(exclude_instructions=True, exclude_function_call=True))

    @function_tool
    async def transfer_to_reception(self, ctx: RunContext, reason: str) -> None:
        """Hand the caller to a human at reception. Say nothing yourself: this tool speaks and connects the call.

        Args:
            reason: Why, in a few English words, e.g. "asked for a person about an insurance claim".
        """
        hand_to_reception(ctx.session, self.state, reason)
        return None

    @function_tool
    async def note_unclear(self, ctx: RunContext) -> str | None:
        """Call this every time you cannot understand what the caller said or wants: slurred or mumbled speech, a
        breaking or cutting line, heavy noise, distorted audio, words that make no sense here, no clear request, or
        they say you misunderstood. Never guess. On the third time in a row the caller is passed to reception."""
        self.state.unclear += 1
        self.state.unclear_now = True
        if self.state.unclear >= 3:
            return await self.transfer_to_reception(ctx, "could not understand the caller after three tries")
        return "Noted. Apologise briefly and ask again in simpler words, or offer two short choices (for example: a health problem, or a question)."

    @function_tool
    async def end_call(self, ctx: RunContext) -> str:
        """End the call once the caller has nothing else. Do not say goodbye before calling this."""
        if self.state.unclear >= 2:  # never hang up on someone we could not understand: a person takes over
            return await self.transfer_to_reception(ctx, "could not understand the caller")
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
        if self.state.looked_up == (mobile_number, date_of_birth):  # same details again is a loop; corrected details are not
            return "Already looked up. Carry on."
        self.state.looked_up = (mobile_number, date_of_birth)
        r = await backend.get("/v1/patients/verify", {"mobile": mobile_number, "dob": date_of_birth})
        nxt = " Next, at reception: call the matching transfer tool now; the desk asks the rest." if isinstance(self, IntakeAgent) else ""
        if not r or not r.get("verified"):
            return "No verified record: treat this as a new patient and do not mention any past visit." + nxt
        visits = "; ".join(f'{v["date"]}: {v["what"]}' for v in r.get("visits", [])[:3]) or "no earlier visits on record"
        if self.state.copilot:
            self.state.copilot.set_flag(returning_patient=r.get("full_name") or True)
        return f'Verified returning patient {r.get("full_name")}. Recent visits: {visits}.' + nxt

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


def hand_to_reception(session: AgentSession, s: CallState, reason: str) -> None:
    """Pass the caller to a person at reception (a warm transfer on phone calls). Without a reception line set up,
    promise a call-back and end the call. Used by the transfer_to_reception tool and by the unclear-audio check in main.py."""
    s.is_transferred = True
    s.transfer_reason = reason[:1000]
    if s.copilot:
        s.copilot.set_flag(transferred=True, transfer_reason=s.transfer_reason)
    if not (SIP_TRUNK_ID and RECEPTION_PHONE):
        session.say(s.line("callback"), allow_interruptions=False).add_done_callback(lambda _: session.shutdown())
        return
    asyncio.create_task(warm_transfer(session, s))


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


ClinicalArea = Literal["medical", "respiratory", "cardiovascular", "gastrointestinal", "mental_health", "musculoskeletal",
                      "eye", "trauma", "emergency", "pharmacy_first", "routine_care"]


class RoutingTools:
    """Every desk can pass the caller to any other, keeping the conversation so far."""

    @function_tool
    async def transfer_to_clinical(self, ctx: RunContext, desk: ClinicalArea):
        """Hand over to the clinical desk that fits the caller's health concern, to ask its questions and take the appointment request.

        Args:
            desk: medical (general), respiratory, cardiovascular, gastrointestinal, mental_health, musculoskeletal, eye, trauma,
                emergency (urgent but unclear), pharmacy_first (hospital pharmacy: medicine availability, price, delivery), routine_care (check-ups, vaccines, tests,
                chronic disease review, pregnancy check-ups).
        """
        return self._handoff(CLINICAL[desk])

    @function_tool
    async def transfer_to_appointments(self, ctx: RunContext):
        """Hand over to reschedule or cancel an appointment, book a review visit with the same doctor, or a video consultation."""
        return self._handoff(AppointmentAgent)

    @function_tool
    async def transfer_to_registration(self, ctx: RunContext):
        """Hand over to register a new patient (hospital ID / UHID card)."""
        return self._handoff(RegistrationAgent)

    @function_tool
    async def transfer_to_records(self, ctx: RunContext):
        """Hand over for a prescription copy, doctor's letter, discharge summary, test report, medical certificate or repeat prescription."""
        return self._handoff(RecordsAgent)

    @function_tool
    async def transfer_to_info(self, ctx: RunContext):
        """Hand over for bills, payments, insurance or government schemes, test prices, timings, jobs or any other hospital question."""
        return self._handoff(InfoAgent)


class IntakeAgent(RoutingTools, VedaAgent):
    """Reception: finds out what the caller needs, takes their details, routes them."""
    step = prompts.INTAKE
    _end_warned = False

    @function_tool
    async def end_call(self, ctx: RunContext) -> str:
        """End the call once the caller has nothing else. Do not say goodbye before calling this."""
        if not self._end_warned and self.state.unclear < 2:
            # Reception never finishes a request itself: the desk asks its own questions (dates, doctor, approval...).
            self._end_warned = True
            return ("Do not end yet. If the caller asked for anything, call the matching transfer tool now (the desk asks its own "
                    "questions). Call end_call again only if they clearly need nothing.")
        return await VedaAgent.end_call(self, ctx)


class AppointmentAgent(RoutingTools, VedaAgent):
    """Medical: rescheduling, cancelling, review visits and video consultations."""
    step = prompts.APPOINTMENTS


class RegistrationAgent(RoutingTools, VedaAgent):
    """Admin: new patient registration."""
    step = prompts.REGISTRATION


class RecordsAgent(RoutingTools, VedaAgent):
    """Admin: documents (prescription copy, letters, reports, medical certificates, repeat prescriptions)."""
    step = prompts.RECORDS


class InfoAgent(RoutingTools, VedaAgent):
    """Admin: general information, bills, insurance, government schemes and knowledge-base questions."""
    step = prompts.ADMIN


class ClinicalAgent(RoutingTools, VedaAgent):
    """A clinical desk; one subclass per area in triage.SPECS."""


# One class per desk ("RespiratoryAgent", ...), so the call record shows which desks the caller went through.
CLINICAL: dict[str, type[ClinicalAgent]] = {
    key: type("".join(w.title() for w in key.split("_")) + "Agent", (ClinicalAgent,), {"step": triage.build(key)})
    for key in triage.SPECS
}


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
