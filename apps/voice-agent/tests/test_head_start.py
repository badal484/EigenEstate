"""The head start (owner, 16 Dec: "it should be instant, like a human"): the reply starts while
the caller pauses and is used only if their turn ends with the same words."""

from __future__ import annotations

import asyncio

from eigen_voice.brain import CallBrain, Say
from eigen_voice.model import GatewayFakeModel

from .fakes import FakeGateway, start_info


def make() -> tuple[CallBrain, FakeGateway]:
    gw = FakeGateway()
    brain = CallBrain(
        start_info(), gw, GatewayFakeModel(gw), model_timeout_s=0.3, filler_after_s=0.05
    )
    brain.head_start_on = True
    return brain, gw


async def said(brain: CallBrain, text: str) -> list[Say]:
    return [s async for s in brain.turn(text, stt_final_ms=120)]


async def baseline(text: str) -> tuple[list[str], int]:
    brain, gw = make()
    brain.head_start_on = False
    out = [s.text for s in await said(brain, text) if s.kind == "speech"]
    return out, len(gw.model_requests)


async def test_the_same_words_use_the_reply_started_in_the_pause() -> None:
    text = "What is the price of Sky Villa?"
    expected, requests = await baseline(text)
    brain, gw = make()
    brain.head_start(text, None)
    await asyncio.sleep(0.05)  # the pause: the draft and the model's first words
    out = [s.text for s in await said(brain, text) if s.kind == "speech"]
    assert out == expected  # the same reply, word for word
    assert brain.report.head_start is True
    assert len(gw.model_requests) == requests  # no second model request
    assert gw.drafts == [text]
    assert gw.caller_lines == [text]  # the turn was saved once, by the real request


async def test_other_final_words_drop_it_and_answer_the_final_words() -> None:
    brain, gw = make()
    brain.head_start("What is the price", None)
    await asyncio.sleep(0.05)
    final = "What is the price of Sky Villa?"
    expected, _ = await baseline(final)
    out = [s.text for s in await said(brain, final) if s.kind == "speech"]
    assert out == expected
    assert brain.report.head_start is False
    assert gw.caller_lines == [final]  # the draft left nothing behind


async def test_talking_again_cancels_it() -> None:
    brain, gw = make()
    text = "What is the price of Sky Villa?"
    brain.head_start(text, None)
    brain.cancel_head_start()
    await said(brain, text)
    assert brain.report.head_start is False
    assert gw.caller_lines == [text]


async def test_a_conversation_that_moved_on_is_never_answered_from_an_old_start() -> None:
    brain, gw = make()
    text = "What is the price of Sky Villa?"
    brain.head_start(text, None)
    await asyncio.sleep(0.05)
    brain.messages.append({"role": "assistant", "content": [{"type": "text", "text": "Sure."}]})
    await said(brain, text)
    assert brain.report.head_start is False


async def test_off_by_default_and_never_while_holding_or_ending() -> None:
    brain, gw = make()
    brain.head_start_on = False
    brain.head_start("Hello there", None)
    assert gw.drafts == [] and brain._head is None
    brain.head_start_on = True
    brain.holding_for_person = True
    brain.head_start("Hello there", None)
    assert brain._head is None
