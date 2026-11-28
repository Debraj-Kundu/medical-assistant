from dataclasses import dataclass, field
from datetime import date

from livekit.agents import Agent, RunContext, function_tool

import prompts

TRANSFERRING = "Transferring you now."
CONNECTED = "You have connected to Veda Medical Center."


@dataclass
class CallState:
    messages: dict[str, str]
    knowledge_base: str
    is_urgent: bool = False
    red_flag_reason: str | None = None
    is_transferred: bool = False
    transfer_reason: str | None = None
    agents_visited: list[str] = field(default_factory=list)


def instructions(state: CallState, step: str) -> str:
    m = state.messages
    return (
        prompts.BASE_RULES.format(today=date.today().isoformat(), **m)
        + "\n"
        + step
        + prompts.KNOWLEDGE.format(knowledge_base=state.knowledge_base)
    )


def _hang_up_after_reply(ctx: RunContext) -> None:
    # The tool's spoken reply shares this speech handle, so the line plays fully before the session closes.
    ctx.speech_handle.add_done_callback(lambda _: ctx.session.shutdown())


class VedaAgent(Agent):
    step = ""

    def __init__(self, state: CallState, chat_ctx=None) -> None:
        state.agents_visited.append(type(self).__name__)
        self.state = state
        super().__init__(instructions=instructions(state, self.step), chat_ctx=chat_ctx)

    async def on_enter(self) -> None:
        if len(self.state.agents_visited) > 1:
            self.session.generate_reply(instructions="Continue the conversation from where it is. Do not greet again.")

    def _handoff(self, cls: type["VedaAgent"]) -> "VedaAgent":
        return cls(self.state, chat_ctx=self.chat_ctx.copy(exclude_instructions=True, exclude_function_call=True))

    @function_tool
    async def flag_emergency(self, ctx: RunContext[CallState], reason: str) -> str:
        """Call immediately when the caller describes any emergency red flag. Ends the call after the emergency message.

        Args:
            reason: The red flag in a few English words, e.g. "chest pain spreading to left arm".
        """
        self.state.is_urgent = True
        self.state.red_flag_reason = reason[:1000]
        _hang_up_after_reply(ctx)
        return f'Say exactly this message, in the caller\'s language, and nothing else: "{self.state.messages["emergency_message"]}"'

    @function_tool
    async def transfer_to_reception(self, ctx: RunContext[CallState], reason: str) -> None:
        """Hand the caller to a human at reception. Say nothing yourself: the transfer lines play and the call ends.

        Args:
            reason: Why, in a few English words, e.g. "asked for a person about an insurance claim".
        """
        self.state.is_transferred = True
        self.state.transfer_reason = reason[:1000]
        # ponytail: fixed lines and no live handoff yet; the receptionist leg comes with phone/SIP.
        ctx.session.say(TRANSFERRING, allow_interruptions=False)
        ctx.session.say(CONNECTED, allow_interruptions=False).add_done_callback(lambda _: ctx.session.shutdown())
        return None  # no model reply: only the two fixed lines are spoken

    @function_tool
    async def end_call(self, ctx: RunContext[CallState]) -> str:
        """End the call once the caller has nothing else. Do not say goodbye before calling this."""
        _hang_up_after_reply(ctx)
        m = self.state.messages
        return f'Say exactly this, in the caller\'s language, and nothing else: "{m["submission_message"]} {m["closing_message"]}"'


class IntakeAgent(VedaAgent):
    step = prompts.INTAKE

    @function_tool
    async def transfer_to_medical(self, ctx: RunContext[CallState]):
        """Hand over to book a new doctor appointment."""
        return self._handoff(MedicalAgent)

    @function_tool
    async def transfer_to_admin(self, ctx: RunContext[CallState]):
        """Hand over for reschedule, cancel, test prices, timings, jobs or other hospital questions."""
        return self._handoff(AdminAgent)


class MedicalAgent(VedaAgent):
    step = prompts.MEDICAL

    @function_tool
    async def transfer_to_admin(self, ctx: RunContext[CallState]):
        """Hand over for reschedule, cancel, test prices, timings, jobs or other hospital questions."""
        return self._handoff(AdminAgent)


class AdminAgent(VedaAgent):
    step = prompts.ADMIN

    @function_tool
    async def transfer_to_medical(self, ctx: RunContext[CallState]):
        """Hand over to book a new doctor appointment."""
        return self._handoff(MedicalAgent)
