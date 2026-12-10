"""The opening waits for the caller's audio (10 Dec: first words heard 8 s after answering)."""

from __future__ import annotations

import asyncio
import time
from types import SimpleNamespace

from livekit import rtc

from eigen_voice.agent import caller_audio_ready


def _room(*pubs: SimpleNamespace) -> SimpleNamespace:
    p = SimpleNamespace(track_publications={str(i): x for i, x in enumerate(pubs)})
    return SimpleNamespace(remote_participants={"caller": p})


async def test_speaks_as_soon_as_the_callers_audio_arrives() -> None:
    audio = SimpleNamespace(kind=rtc.TrackKind.KIND_AUDIO, subscribed=False)
    room = _room(audio)

    async def subscribe_later() -> None:
        await asyncio.sleep(0.1)
        audio.subscribed = True

    task = asyncio.ensure_future(subscribe_later())
    started = time.monotonic()
    assert await caller_audio_ready(room, wait_s=2.0, settle_s=0.0)  # type: ignore[arg-type]
    assert time.monotonic() - started < 1.0
    await task


async def test_never_waits_longer_than_the_limit() -> None:
    room = _room(SimpleNamespace(kind=rtc.TrackKind.KIND_VIDEO, subscribed=True))
    started = time.monotonic()
    assert not await caller_audio_ready(room, wait_s=0.2, settle_s=0.0)  # type: ignore[arg-type]
    assert time.monotonic() - started < 0.6
    assert not await caller_audio_ready(None)
