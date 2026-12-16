"""Every turn ends with one summary line (how it ended, gateway action, sentences, model rounds,
lookups, time), and never with the caller's words: a turn that says nothing must be visible in
the log (16 Dec call 21a2126f: a reply was never spoken and the log could not say why)."""

from __future__ import annotations

import logging
from collections.abc import AsyncGenerator
from typing import cast

import pytest

from .test_brain import make, said


def summaries(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [r.getMessage() for r in caplog.records if r.getMessage().startswith("turn ")]


async def test_a_finished_turn_logs_its_summary_without_the_callers_words(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="eigen_voice.brain")
    brain, _ = make()
    out = await said(brain, "What is the price of Sky Villa? Zebracorn here.")
    [line] = summaries(caplog)
    assert line.startswith("turn done: RESPOND, ")
    assert f"{len(out)} sentence(s)" in line
    assert "tools get_price_quote" in line
    assert "Zebracorn" not in line and "Sky Villa" not in line


async def test_a_turn_dropped_by_the_caller_logs_cancelled(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO, logger="eigen_voice.brain")
    brain, _ = make()
    gen = cast(
        AsyncGenerator[object], brain.turn("What is the price of Sky Villa?", stt_final_ms=120)
    )
    await anext(gen)
    # LiveKit closes the reply when the caller speaks over it.
    await gen.aclose()
    [line] = summaries(caplog)
    assert line.startswith("turn cancelled: RESPOND, 1 sentence(s)")
