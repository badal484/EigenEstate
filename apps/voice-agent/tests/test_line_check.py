"""11 Dec call f3b2d77f: the caller kept saying "Hello? Are you hearing?"; each such turn cut off
the advisor's late reply and started a new one, so they heard nothing. And a transcript line cut
off mid-save made every later turn of that call fail (KeyError 'text')."""

from __future__ import annotations

import asyncio
import contextlib
from typing import Any

from eigen_voice.silence import is_are_you_there

from .fakes import FakeGateway
from .test_not_heard import runtime


def test_only_turns_that_just_check_the_line() -> None:
    for text in (
        "Hello.",
        "Hello? Hello?",
        "Are you hearing?",
        "Hello, can you hear me sir?",
        "हेलो हेलो",
        "awaaz aa rahi hai?",
    ):
        assert is_are_you_there(text), text
    for text in (
        "Yes.",
        "No.",
        "yes yes",
        "Hello, I want a 3 BHK",
        "Hello Namaste. Naanu number ade nanage gottilla.",
        "",
    ):
        assert not is_are_you_there(text), text


async def test_a_hello_after_a_cut_off_reply_is_answered_at_once_and_cannot_be_cut() -> None:
    rt = runtime(FakeGateway())
    rt.text_mode = False
    spoken: list[tuple[str, bool]] = []

    async def speak(says: Any, interruptible: bool = True) -> None:
        spoken.extend((s.text, interruptible) for s in says)

    rt.speak = speak  # type: ignore[method-assign]
    # Without a cut-off reply, "Hello" is an ordinary turn (it may answer "am I speaking with").
    assert not rt.answers_line_check("Hello.")
    rt.brain.unheard = "अच्छा। May I know your name, Sir?"
    assert not rt.answers_line_check("My name is Asha.")  # a real answer goes to the model
    assert rt.answers_line_check("Are you hearing?")
    await asyncio.sleep(0.05)
    assert spoken == [("Yes, I'm here. May I know your name, Sir?", False)]
    assert rt.brain.unheard is None  # used once


async def test_a_transcript_line_cut_off_mid_save_does_not_break_later_turns() -> None:
    gw = FakeGateway()
    rt = runtime(gw)
    brain = rt.brain
    calls = {"n": 0}
    real = gw.agent_line

    async def flaky(text: str, **kw: Any) -> Any:
        calls["n"] += 1
        if calls["n"] == 1:
            raise asyncio.CancelledError()  # the caller cut the turn off while saving
        return await real(text, **kw)

    gw.agent_line = flaky  # type: ignore[method-assign]
    brain._begin_turn(None)  # pyright: ignore[reportPrivateUsage]
    await brain._line("First reply.")  # pyright: ignore[reportPrivateUsage]
    with contextlib.suppress(asyncio.CancelledError):
        await brain.end_turn()
    brain._begin_turn(None)  # pyright: ignore[reportPrivateUsage]
    await brain._line("Second reply.")  # pyright: ignore[reportPrivateUsage]
    await brain.end_turn()  # used to raise KeyError: 'text'
    assert [line["text"] for line in gw.lines][-1:] == ["Second reply."]


async def test_the_whole_question_is_said_again_not_its_missing_end() -> None:
    """18 Dec call: "Yes, I'm here. looking at?"."""
    rt = runtime(FakeGateway())
    rt.text_mode = False
    spoken: list[str] = []

    async def speak(says: Any, interruptible: bool = True) -> None:
        spoken.extend(s.text for s in says)

    rt.speak = speak  # type: ignore[method-assign]
    rt._last_said = "I'm Ram. Which area are you looking at?"  # pyright: ignore[reportPrivateUsage]
    rt.brain.unheard = "looking at?"
    assert rt.answers_line_check("Hello?")
    await asyncio.sleep(0.05)
    assert spoken == ["Yes, I'm here. Which area are you looking at?"]
