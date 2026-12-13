"""Loop guards: a mobile number given in parts, and a question asked twice."""
import asyncio
import json
import unittest

from livekit.agents import StopResponse
from livekit.agents.llm import ChatContext, ChatMessage

import agents


def make():
    m = json.load(open("../configurations/messages.json"))
    st = agents.CallState(messages=m, knowledge_base="", today="t", room="r")
    return agents.IntakeAgent(st), st


def ctx(*assistant):
    c = ChatContext()
    for a in assistant:
        c.add_message(role="assistant", content=a)
    return c


class Guards(unittest.IsolatedAsyncioTestCase):
    async def test_number_in_parts_waits_then_reads_back(self):
        a, st = make()
        c = ctx("Could you please tell me your mobile number?")
        a._number_pause = lambda: asyncio.sleep(100)  # no real session in tests
        with self.assertRaises(StopResponse):
            await a.on_user_turn_completed(c, c.add_message(role="user", content="98853"))
        await a.on_user_turn_completed(c, c.add_message(role="user", content="87136"))
        notes = [m.text_content for m in c.items if m.role == "system"]
        self.assertIn("9 8 8 5 3 8 7 1 3 6", notes[-1])
        self.assertEqual(st.digits, "")

    async def test_whole_number_or_age_is_not_held(self):
        a, st = make()
        c = ctx("And your mobile number?")
        await a.on_user_turn_completed(c, c.add_message(role="user", content="9885387136"))
        c2 = ctx("How old is the patient?")
        await a.on_user_turn_completed(c2, c2.add_message(role="user", content="45"))

    async def test_native_digits_count(self):
        a, st = make()
        c = ctx("आपका मोबाइल नंबर बताइए")
        a._number_pause = lambda: asyncio.sleep(100)
        with self.assertRaises(StopResponse):
            await a.on_user_turn_completed(c, c.add_message(role="user", content="९८८५३"))
        self.assertEqual(st.digits, "98853")

    async def test_repeat_question_is_stopped(self):
        a, _ = make()
        c = ctx("May I know your full name, please?", "May I know your full name please?")
        await a.on_user_turn_completed(c, c.add_message(role="user", content="ಉಷಾ"))
        self.assertTrue(any("asked this twice" in (m.text_content or "") for m in c.items if m.role == "system"))

    async def test_language_note_only_on_change(self):
        a, st = make()
        c = ctx("Hello")
        await a.on_user_turn_completed(c, c.add_message(role="user", content="Hi Veda"))
        st.language = "te"  # set by the transcript handler on a real Telugu sentence
        await a.on_user_turn_completed(c, c.add_message(role="user", content="నాకు రేపు అపాయింట్‌మెంట్ కావాలి"))
        await a.on_user_turn_completed(c, c.add_message(role="user", content="అవును"))
        self.assertEqual(sum("switched to" in (m.text_content or "") for m in c.items if m.role == "system"), 1)


class Escalation(unittest.IsolatedAsyncioTestCase):
    async def test_third_unclear_goes_to_reception(self):
        a, st = make()
        moved = []

        async def fake_transfer(ctx, reason):
            moved.append(reason)
        a.transfer_to_reception = fake_transfer
        await a.note_unclear(None)
        await a.note_unclear(None)
        self.assertEqual(moved, [])
        await a.note_unclear(None)
        self.assertEqual(len(moved), 1)

    async def test_reception_without_phone_line_promises_call_back(self):
        # Used by note_unclear and by the unclear-audio check (main.py). With no reception line: call-back, then hang up.
        a, st = make()
        said, ended = [], []

        class Handle:
            def add_done_callback(self, fn):
                fn(self)

        class Session:
            def say(self, text, allow_interruptions=True):
                said.append(text)
                return Handle()

            def shutdown(self):
                ended.append(True)
        agents.SIP_TRUNK_ID, agents.RECEPTION_PHONE = "", ""
        agents.hand_to_reception(Session(), st, "could not understand the caller after three tries (unclear audio or bad line)")
        self.assertTrue(st.is_transferred)
        self.assertIn("unclear audio", st.transfer_reason)
        self.assertEqual(said, [st.line("callback")])
        self.assertEqual(ended, [True])

    async def test_no_hang_up_on_unclear_caller(self):
        a, st = make()
        moved = []

        async def fake_transfer(ctx, reason):
            moved.append(reason)
        a.transfer_to_reception = fake_transfer
        st.unclear = 2
        await agents.VedaAgent.end_call(a, None)
        self.assertEqual(len(moved), 1)

    async def test_unclear_resets_after_an_understood_turn(self):
        a, st = make()
        moved = []

        async def fake_transfer(ctx, reason):
            moved.append(reason)
        a.transfer_to_reception = fake_transfer
        await a.note_unclear(None)
        await a.note_unclear(None)
        c = ctx("Sorry, could you say that again?")
        await a.on_user_turn_completed(c, c.add_message(role="user", content="sorry, I want to see a doctor for knee pain"))  # after the turn that called note_unclear
        c2 = ctx("Which knee?")
        await a.on_user_turn_completed(c2, c2.add_message(role="user", content="the left one"))  # understood: no note_unclear
        self.assertEqual(st.unclear, 0)
        hung = []
        agents._hang_up_after_reply = lambda ctx: hung.append(True)
        await agents.VedaAgent.end_call(a, None)
        self.assertEqual(hung, [True])
        self.assertEqual(moved, [])  # finished normally: thanked and ended, not sent to reception

    async def test_date_digits_are_not_held_as_a_number(self):
        a, st = make()
        c = ctx("Thank you. Could you tell me your mobile number? And your date of birth?")
        await a.on_user_turn_completed(c, c.add_message(role="user", content="15 3 1985"))
        self.assertEqual(st.digits, "")

    async def test_corrected_details_can_be_looked_up_again(self):
        a, st = make()
        calls = []

        async def fake_get(path, params):
            calls.append(params)
            return {"verified": False}
        agents.backend.get = fake_get
        await a.lookup_patient(None, "9876543210", "1985-03-05")
        await a.lookup_patient(None, "9876543210", "1985-03-05")
        await a.lookup_patient(None, "9876543210", "1985-05-03")
        self.assertEqual(len(calls), 2)

    async def test_reception_must_hand_over_before_ending(self):
        a, st = make()
        r = await a.end_call(None)
        self.assertIn("transfer tool", r)

    def test_language_line_in_new_desk(self):
        _, st = make()
        st.replied_in, st.language = "en", "te"
        desk = agents.CLINICAL["gastrointestinal"](st)
        self.assertIn("CURRENT LANGUAGE: TELUGU", desk.instructions)

    async def test_first_sentence_in_telugu_switches_at_once(self):
        # Greeted in English; the caller's very first sentence is Telugu (main.on_transcript has set language).
        a, st = make()
        st.language = "te"
        c = ctx("Namaste! How may I assist you today?")
        msg = ChatMessage(role="user", content=["నాకు అప్పాయింట్మెంట్ బుకింగ్ కావాలి"])
        await a.on_user_turn_completed(c, msg)
        self.assertIn("CURRENT LANGUAGE: TELUGU", a.instructions)

    async def test_switches_every_time_the_caller_changes_language(self):
        a, st = make()
        c = ctx("Namaste! How may I assist you today?")
        for lang, name, said in [("te", "TELUGU", "నాకు అప్పాయింట్మెంట్ బుకింగ్ కావాలి"),
                                 ("hi", "HINDI", "मुझे कमर में बहुत दर्द है"),
                                 ("ta", "TAMIL", "எனக்கு முதுகு வலி இருக்கிறது"),
                                 ("en", "ENGLISH", "please speak in English now")]:
            st.language = lang  # main.on_transcript sets this from each full sentence
            await a.on_user_turn_completed(c, ChatMessage(role="user", content=[said]))
            self.assertIn(f"CURRENT LANGUAGE: {name}", a.instructions)
            self.assertEqual(a.instructions.count("CURRENT LANGUAGE"), 1)  # the old language line is replaced, not stacked


if __name__ == "__main__":
    unittest.main()
