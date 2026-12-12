"""Loop guards: a mobile number given in parts, and a question asked twice."""
import asyncio
import json
import unittest

from livekit.agents import StopResponse
from livekit.agents.llm import ChatContext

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

    async def test_no_hang_up_on_unclear_caller(self):
        a, st = make()
        moved = []

        async def fake_transfer(ctx, reason):
            moved.append(reason)
        a.transfer_to_reception = fake_transfer
        st.unclear = 2
        await agents.VedaAgent.end_call(a, None)
        self.assertEqual(len(moved), 1)

    async def test_reception_must_hand_over_before_ending(self):
        a, st = make()
        r = await a.end_call(None)
        self.assertIn("transfer tool", r)

    def test_language_line_in_new_desk(self):
        _, st = make()
        st.replied_in, st.language = "en", "te"
        desk = agents.CLINICAL["gastrointestinal"](st)
        self.assertIn("CURRENT LANGUAGE: TELUGU", desk.instructions)


if __name__ == "__main__":
    unittest.main()
