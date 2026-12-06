import asyncio
from collections.abc import AsyncIterator

from livekit.agents import FlushSentinel

from eigen_voice.agent import flow_to_speech
from eigen_voice.brain import Say


async def says(*items: tuple[str, float]) -> AsyncIterator[Say]:
    for text, delay in items:
        await asyncio.sleep(delay)
        yield Say(text, "speech")


async def collect(source: AsyncIterator[Say], wait_s: float = 0.05) -> list[str]:
    return [
        "<flush>" if isinstance(c, FlushSentinel) else c
        async for c in flow_to_speech(source, wait_s=wait_s)
    ]


async def test_first_line_is_flushed_and_the_rest_flows_as_one_stream() -> None:
    out = await collect(says(("Hi.", 0), ("Baner has two options.", 0), ("Shall I share?", 0)))
    assert out == ["Hi. ", "<flush>", "Baner has two options. ", "Shall I share? "]


async def test_a_slow_next_sentence_flushes_what_is_waiting() -> None:
    out = await collect(says(("Sure.", 0), ("Let me check.", 0), ("It is free.", 0.2)))
    assert out == ["Sure. ", "<flush>", "Let me check. ", "<flush>", "It is free. "]


async def test_stopping_early_closes_the_brain_turn() -> None:
    closed = asyncio.Event()

    async def turn() -> AsyncIterator[Say]:
        try:
            yield Say("One.", "speech")
            await asyncio.sleep(10)
            yield Say("Never.", "speech")
        finally:
            closed.set()

    flow = flow_to_speech(turn(), wait_s=0.01)
    assert await anext(flow) == "One. "
    await flow.aclose()
    assert closed.is_set()
