"""Measuring mishearing (ADR 0086, owner, 11 Dec: "it didn't hear correct words from the
client"): each caller line is heard again and only word counts go to the gateway."""

from __future__ import annotations

import asyncio

from eigen_voice.agent import CallRuntime
from eigen_voice.brain import CallBrain
from eigen_voice.hearing import compare, edit_distance, words
from eigen_voice.model import GatewayFakeModel

from .fakes import FakeGateway, start_info


def test_words_ignore_case_punctuation_and_keep_indian_scripts_whole() -> None:
    assert words("Yes, 2 BHK in Whitefield!") == ["yes", "2", "bhk", "in", "whitefield"]
    assert words("हाँ जी, बताइए।") == ["हाँ", "जी", "बताइए"]
    assert words("ಹೌದು, ಕನ್ನಡ.") == ["ಹೌದು", "ಕನ್ನಡ"]


def test_edit_distance() -> None:
    assert edit_distance([], []) == 0
    assert edit_distance(["a", "b"], ["a", "b"]) == 0
    assert edit_distance(["a"], ["a", "b"]) == 1  # dropped
    assert edit_distance(["a", "x", "b"], ["a", "b"]) == 1  # added
    assert edit_distance(["banner"], ["baner"]) == 1  # changed


def test_compare_counts_the_live_mistakes_against_the_second_listen() -> None:
    same = compare("Budget is 80 lakh.", "budget is 80 lakh")
    assert same is not None and (same.words, same.edits) == (4, 0)
    wrong = compare("Banner side, two BHK", "Baner side, 2 BHK please")
    assert wrong is not None and (wrong.words, wrong.edits) == (5, 3)
    assert round(wrong.rate, 1) == 0.6
    # The live stream dropped the whole answer (11 Dec call c421c5ab).
    dropped = compare("", "Tell me.")
    assert dropped is not None and (dropped.words, dropped.edits) == (2, 2)
    # The second listen heard nothing: nothing to judge by.
    assert compare("Hello?", "") is None


def runtime(gw: FakeGateway) -> CallRuntime:
    brain = CallBrain(start_info(), gw, GatewayFakeModel(gw), filler_after_s=0.05)

    async def hang_up(_leave_only: bool) -> None:
        return None

    return CallRuntime(brain, gw, text_mode=False, transferer=None, hang_up=hang_up, recorder=None)


async def _done(value: str) -> str:
    return value


async def test_only_the_counts_reach_the_gateway() -> None:
    gw = FakeGateway()
    rt = runtime(gw)
    seq: asyncio.Future[int] = asyncio.get_event_loop().create_future()
    seq.set_result(7)
    second = asyncio.ensure_future(_done("Baner side, 2 BHK please"))
    await rt.measure_hearing("Banner side, two BHK", second, seq)
    assert gw.hearings == [(7, 5, 3)]


async def test_sensitive_numbers_are_masked_on_both_sides_first() -> None:
    gw = FakeGateway()
    rt = runtime(gw)
    seq: asyncio.Future[int] = asyncio.get_event_loop().create_future()
    seq.set_result(3)
    # The live line was already masked; the second listen is masked the same way, so the
    # number is not counted as misheard (and never leaves the agent).
    from eigen_voice.redaction import redact_live

    live, _ = redact_live("my aadhaar is 2345 6789 0123")
    second = asyncio.ensure_future(_done("my aadhaar is 2345 6789 0123"))
    await rt.measure_hearing(live, second, seq)
    assert gw.hearings and gw.hearings[0][2] == 0


async def test_a_second_listen_that_never_comes_back_changes_nothing() -> None:
    gw = FakeGateway()
    rt = runtime(gw)
    seq: asyncio.Future[int] = asyncio.get_event_loop().create_future()
    seq.set_result(1)
    second = asyncio.ensure_future(_done(""))
    await rt.measure_hearing("Hello?", second, seq)
    assert gw.hearings == []
