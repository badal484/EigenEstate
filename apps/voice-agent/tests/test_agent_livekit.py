"""The real LiveKit AgentSession in text testing mode, with the fake gateway and fake model."""

from __future__ import annotations

import contextlib
from collections.abc import AsyncIterator
from typing import Any

from livekit.agents import AgentSession, llm, room_io

from eigen_voice.agent import AdvisorAgent, CallRuntime, typed_line
from eigen_voice.brain import CallBrain
from eigen_voice.model import GatewayFakeModel, gateway_only_llm

from .fakes import FakeGateway, load_phrases, start_info

PHRASES = load_phrases()


class Call:
    def __init__(self, gw: FakeGateway | None = None, **start: Any) -> None:
        self.gw = gw or FakeGateway()
        self.hung_up: list[bool] = []
        self.brain = CallBrain(
            start_info(**start), self.gw, GatewayFakeModel(self.gw), filler_after_s=0.05
        )

        async def hang_up(leave_only: bool) -> None:
            self.hung_up.append(leave_only)

        self.rt = CallRuntime(
            self.brain, self.gw, text_mode=True, transferer=None, hang_up=hang_up, recorder=None
        )
        self.session = AgentSession(llm=gateway_only_llm())
        self.rt.attach(self.session, None)

    async def __aenter__(self) -> Call:
        await self.session.__aenter__()
        await self.session.start(AdvisorAgent(self.rt))
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.session.__aexit__(*exc)  # type: ignore[arg-type]

    def assistant_texts(self) -> list[str]:
        return [
            i.text_content or ""
            for i in self.session.history.items
            if isinstance(i, llm.ChatMessage) and i.role == "assistant"
        ]


async def test_ai_disclosure_is_always_first() -> None:
    async with Call() as c:
        await c.session.run(user_input="Hello")
        texts = c.assistant_texts()
        assert texts[0] == PHRASES["en"]["opening"]
        assert c.gw.lines[0]["text"] == PHRASES["en"]["opening"]


async def test_tool_calls_go_through_the_gateway() -> None:
    async with Call() as c:
        result = await c.session.run(user_input="What is the price of Sky Villa?")
        result.expect.next_event().is_message(role="assistant")
        assert [t[0] for t in c.gw.tool_calls] == ["get_price_quote"]
        assert "one crore twenty-five lakh rupees" in c.assistant_texts()[-1]


async def test_grounding_check_blocks_a_made_up_price() -> None:
    async with Call() as c:
        await c.session.run(user_input="Give me a made up price")
        last = c.assistant_texts()[-1]
        assert "99" not in last
        assert PHRASES["en"]["fallback"] in last
        assert c.gw.lines[-1]["grounding"] == "FAILED"


async def test_asking_for_a_person_hands_over() -> None:
    async with Call() as c:
        await c.session.run(user_input="Can I speak to a person?")
        assert ("transfer", "CUSTOMER_ASKED") in c.gw.calls
        assert PHRASES["en"]["transferring"] in c.assistant_texts()[-1]


async def test_pressing_zero_hands_over() -> None:
    async with Call() as c:
        await c.rt.keypad_zero()
        assert c.gw.events == ["KEYPAD_0"]
        assert ("transfer", "CUSTOMER_ASKED") in c.gw.calls


async def test_dont_call_me_withdraws_consent_and_ends_the_call() -> None:
    async with Call() as c:
        await c.session.run(user_input="Don't call me again")
        assert c.gw.consent_withdrawn
        assert PHRASES["en"]["dontCallConfirm"] in c.assistant_texts()[-1]
        # The end is reported and the line is hung up once the goodbye has played.
        await c.rt.on_agent_listening()
        assert c.gw.ended == ("COMPLETED", "DONT_CALL")
        assert c.hung_up == [False]


async def test_hindi_caller_gets_a_hindi_answer() -> None:
    async with Call() as c:
        await c.session.run(user_input="Sky Villa की कीमत क्या है?")
        assert "एक करोड़ पच्चीस लाख रुपये" in c.assistant_texts()[-1]
        assert c.brain.locale == "hi"


async def test_no_advisor_method_is_hidden_by_a_livekit_attribute() -> None:
    """LiveKit's Agent sets private attributes (_tts, _stt, _llm, ...) in its constructor; a
    method of ours with the same name would be hidden and fail only on a real audio call."""
    agent = AdvisorAgent(Call().rt)
    hidden = [
        name
        for name, value in vars(AdvisorAgent).items()
        if callable(value) and name in vars(agent)
    ]
    assert hidden == []


class _Speech:
    def __init__(self, interruptible: bool) -> None:
        self.allow_interruptions = interruptible
        self.waited = False

    async def wait_for_playout(self) -> None:
        self.waited = True


class _Session:
    def __init__(self, speech: _Speech | None) -> None:
        self.current_speech = speech
        self.replies: list[str] = []

    @contextlib.asynccontextmanager
    async def _claim_user_turn(self) -> AsyncIterator[None]:
        yield

    async def interrupt(self) -> None:
        if self.current_speech and not self.current_speech.allow_interruptions:
            raise RuntimeError("This generation handle does not allow interruptions")

    def generate_reply(self, user_input: str) -> None:
        self.replies.append(user_input)


async def test_a_typed_line_during_the_disclosure_waits_instead_of_being_dropped() -> None:
    disclosure = _Speech(interruptible=False)
    session = _Session(disclosure)
    event = room_io.TextInputEvent(text="I want a 2 BHK", info=None, participant=None)  # type: ignore[arg-type]
    await typed_line(session, event)  # type: ignore[arg-type]
    assert disclosure.waited
    assert session.replies == ["I want a 2 BHK"]


async def test_words_heard_count_as_speaking_even_when_the_voice_detector_missed_them() -> None:
    # Quiet phone audio: the voice detector never flagged speech, but speech-to-text heard the
    # caller. The silence timer must not ask "are you still there?" while they are answering.
    from livekit.agents.voice.events import UserInputTranscribedEvent

    from eigen_voice.silence import SilenceAction

    call = Call()
    call.rt.silence.agent_listening(0.0)
    call.session.emit(
        "user_input_transcribed",
        UserInputTranscribedEvent(transcript="can you book a site visit", is_final=False),
    )
    assert call.rt.silence.poll(1000.0) is SilenceAction.NONE
    # An empty transcript is not speech.
    call.rt.silence.agent_listening(0.0)
    call.session.emit(
        "user_input_transcribed", UserInputTranscribedEvent(transcript="  ", is_final=False)
    )
    assert call.rt.silence.poll(1000.0) is SilenceAction.PROMPT
