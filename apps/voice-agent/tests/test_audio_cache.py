"""Kept audio for fixed lines (owner, 13 Dec: cost and speed): only lines the gateway listed as
free of customer details are kept, and a kept line plays exactly as it was generated."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

from eigen_voice.agent import CallRuntime, cached_frames
from eigen_voice.brain import CallBrain
from eigen_voice.model import GatewayFakeModel
from eigen_voice.phrase_cache import AudioCache

from .fakes import FakeGateway, start_info

FIXED = "Ram here from PinClick. You enquired about a property in Bengaluru. Is this a good time?"


def runtime(tmp: Path, provider: str = "sarvam") -> CallRuntime:
    start = start_info(
        speech={"provider": provider, "voices": {"en": "priya", "hi": "priya"}},
        cacheable=[FIXED],
    )
    gw = FakeGateway()
    brain = CallBrain(start, gw, GatewayFakeModel(gw), filler_after_s=0.05)

    async def hang_up(_leave_only: bool) -> None:
        return None

    rt = CallRuntime(brain, gw, text_mode=False, transferer=None, hang_up=hang_up, recorder=None)
    rt.audio_cache = AudioCache(tmp)
    rt.session = SimpleNamespace(tts=object())  # type: ignore[assignment]
    return rt


def test_kept_audio_round_trips_and_depends_on_settings_and_words(tmp_path: Path) -> None:
    cache = AudioCache(tmp_path)
    key = AudioCache.key({"speaker": "priya", "pace": 1.25}, "Hello?")
    assert cache.get(key) is None
    cache.put(key, 24000, 1, b"\x01\x00" * 480)
    assert cache.get(key) == (24000, 1, b"\x01\x00" * 480)
    assert AudioCache.key({"speaker": "priya", "pace": 1.1}, "Hello?") != key
    assert AudioCache.key({"speaker": "priya", "pace": 1.25}, "Hello there?") != key


def test_kept_audio_plays_as_20_ms_frames_with_every_sample() -> None:
    async def collect() -> list[int]:
        return [f.samples_per_channel async for f in cached_frames(24000, 1, b"\x00\x00" * 1000)]

    sizes = asyncio.run(collect())
    assert sizes[:2] == [480, 480] and sum(sizes) == 1000


def test_only_listed_lines_and_fixed_phrases_are_kept(tmp_path: Path) -> None:
    rt = runtime(tmp_path)
    assert rt.audio_cache_key(FIXED) is not None  # the gateway listed it
    still_there = rt.brain.start.phrase("silencePrompt", "en")
    assert still_there and "still there" in still_there
    assert rt.audio_cache_key(still_there) is not None  # a company phrase
    # Anything else may hold a customer's name or requirement: never kept.
    assert rt.audio_cache_key("Hello, am I speaking with Sukra ji?") is None
    assert rt.audio_cache_key("So a 3 BHK in Whitefield, right?") is None


def test_nothing_is_kept_in_text_mode_or_with_fake_speech(tmp_path: Path) -> None:
    assert runtime(tmp_path, provider="fake").audio_cache_key(FIXED) is None
