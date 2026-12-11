"""Second listen for short answers the live speech-to-text drops (11 Dec call c421c5ab: "Yeah.",
"Tell me.", "Yes." never came from the live stream; the batch endpoint heard all three)."""

from __future__ import annotations

import asyncio
import io
import wave
from typing import Any

import httpx
import pytest

from eigen_voice import agent as agent_module
from eigen_voice.rescue import RATE, CallerAudio, SpeechRescue
from eigen_voice.silence import NotHeardTracker

from .fakes import FakeGateway
from .test_not_heard import runtime


def pcm(seconds: float, value: int = 900) -> bytes:
    return (value.to_bytes(2, "little", signed=True)) * int(RATE * seconds)


def test_keeps_only_the_last_seconds_and_clips_by_time() -> None:
    a = CallerAudio(keep_s=2.0)
    for i in range(50):  # 5 s of 100 ms pieces
        a.add(pcm(0.1, i), 10.0 + i * 0.1)
    assert len(a.clip(0.0, 100.0)) <= int(2.1 * RATE) * 2  # older audio is dropped
    piece = a.clip(14.0, 14.25)
    assert len(piece) == 3 * int(0.1 * RATE) * 2  # 14.0, 14.1, 14.2


def sarvam(transcript: str | None = None, status: int = 200, seen: list[Any] | None = None):
    def handle(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(request)
        if status != 200:
            return httpx.Response(status, json={"error": "x"})
        return httpx.Response(200, json={"transcript": transcript or ""})

    return httpx.AsyncClient(transport=httpx.MockTransport(handle))


async def test_sends_the_turn_with_some_audio_before_it_and_returns_the_words() -> None:
    seen: list[httpx.Request] = []
    r = SpeechRescue("test-key", "en-IN", client=sarvam("Tell me.", seen=seen))
    for i in range(40):  # 4 s of audio, 100 ms pieces arriving at 20.0 .. 23.9
        r.add(pcm(0.1), 20.0 + i * 0.1)
    assert await r.words(22.0, 22.7) == "Tell me."
    req = seen[0]
    assert req.url == httpx.URL("https://api.sarvam.ai/speech-to-text")
    assert req.headers["api-subscription-key"] == "test-key"
    body = req.content
    assert b'name="language_code"\r\n\r\nen-IN' in body
    assert b'name="model"\r\n\r\nsaaras:v4' in body
    wav_start = body.index(b"RIFF")
    with wave.open(io.BytesIO(body[wav_start:])) as w:
        assert w.getframerate() == RATE and w.getnchannels() == 1
        # 0.6 s before the detector's start, 0.2 s after its end: about 1.5 s.
        assert 1.3 <= w.getnframes() / RATE <= 1.7


async def test_long_turns_errors_and_too_little_audio_give_nothing() -> None:
    seen: list[httpx.Request] = []
    r = SpeechRescue("k", "en-IN", client=sarvam("words", seen=seen))
    for i in range(80):
        r.add(pcm(0.1), 30.0 + i * 0.1)
    assert await r.words(30.0, 35.0) == ""  # a long turn: the live stream gets those
    assert seen == []
    assert await r.words(100.0, 100.5) == ""  # no audio kept for that time
    failing = SpeechRescue("k", "en-IN", client=sarvam(status=500))
    failing.add(pcm(1.0), 1.0)
    assert await failing.words(0.5, 1.0) == ""

    def boom(_request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("slow")

    broken = SpeechRescue(
        "k", "en-IN", client=httpx.AsyncClient(transport=httpx.MockTransport(boom))
    )
    broken.add(pcm(1.0), 1.0)
    assert await broken.words(0.5, 1.0) == ""


def test_the_tracker_remembers_when_the_wordless_speech_was() -> None:
    t = NotHeardTracker(min_speech_s=0.3)
    t.speech_started(10.0)
    t.speech_ended(10.1)  # too short: a click
    assert t.last_span is None
    t.speech_started(11.0)
    t.speech_ended(11.7)
    assert t.last_span == (11.0, 11.7)


class FakeRescue:
    def __init__(self, words: str, delay: float = 0.0) -> None:
        self._words = words
        self.delay = delay
        self.asked: list[tuple[float, float]] = []

    async def words(self, start: float, end: float) -> str:
        self.asked.append((start, end))
        await asyncio.sleep(self.delay)
        return self._words


async def test_the_runtime_answers_what_the_second_listen_heard(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rt = runtime(FakeGateway())
    rt.rescue = FakeRescue("Yes.")  # type: ignore[assignment]
    rt.start_rescue((5.0, 5.6))
    assert await rt.take_rescue() == "Yes."
    assert await rt.take_rescue() == ""  # used once

    replies: list[str] = []

    async def fake_reply(_session: Any, text: str) -> None:
        replies.append(text)

    monkeypatch.setattr(agent_module, "reply_text", fake_reply)
    rt.session = object()  # type: ignore[assignment]
    await rt.reply_to_words("my aadhaar is 2345 6789 0123")
    assert replies and "2345 6789 0123" not in replies[0]


async def test_live_words_or_new_speech_cancel_the_second_listen() -> None:
    rt = runtime(FakeGateway())
    rt.rescue = FakeRescue("Yes.", delay=5.0)  # type: ignore[assignment]
    rt.start_rescue((5.0, 5.6))
    rt.cancel_rescue()
    assert await rt.take_rescue() == ""
    # A slow second listen gives up after its wait, falling back to "Yes, I'm here".
    rt.rescue = FakeRescue("Yes.", delay=5.0)  # type: ignore[assignment]
    rt.start_rescue((5.0, 5.6))
    task = rt._rescue_task  # pyright: ignore[reportPrivateUsage]
    assert task is not None
    task.cancel()
    assert await rt.take_rescue() == ""
