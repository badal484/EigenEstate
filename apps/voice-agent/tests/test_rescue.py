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


# ------------------------------------------------------------------ the turn's language


async def test_identify_returns_the_detected_language_and_its_script() -> None:
    def handle(request: httpx.Request) -> httpx.Response:
        assert b'name="language_code"\r\n\r\nunknown' in request.content
        return httpx.Response(
            200,
            json={
                "transcript": "ನನಗೆ ಗೊತ್ತಿಲ್ಲ.",
                "language_code": "kn-IN",
                "language_probability": 1.0,
            },
        )

    r = SpeechRescue("k", "en-IN", client=httpx.AsyncClient(transport=httpx.MockTransport(handle)))
    r.add(pcm(2.0), 5.0)
    heard = await r.identify(4.0, 5.0)
    assert heard is not None
    assert (heard.locale, heard.probability, heard.text) == ("kn", 1.0, "ನನಗೆ ಗೊತ್ತಿಲ್ಲ.")
    assert await r.identify(0.0, 20.0) is None  # too long a turn to send


class FakeIdentify:
    def __init__(self, heard: Any) -> None:
        self.heard = heard
        self.language = "en-IN"

    async def identify(self, start: float, end: float) -> Any:
        return self.heard


class FakeStream:
    def __init__(self) -> None:
        self.options: list[dict[str, Any]] = []

    def update_options(self, **kw: Any) -> None:
        self.options.append(kw)


def with_heard(heard: Any) -> Any:
    rt = runtime(FakeGateway())
    rt.rescue = FakeIdentify(heard)  # type: ignore[assignment]
    rt.live_stt_language = "en-IN"
    rt._turn_start = 1.0  # pyright: ignore[reportPrivateUsage]
    rt.start_language_check(2.0)
    return rt


async def test_a_kannada_turn_goes_to_the_gateway_in_kannada_and_the_stream_follows() -> None:
    from eigen_voice.rescue import Heard

    rt = with_heard(Heard("ಏನಿಲ್ಲ ಅವಾಗ ಆಯ್ತು. next ನಾ ಕೊಡ್ತೀನಿ.", "kn", 1.0))
    text, locale = await rt.check_language("Enilla avaaga aaytu. Yes sir.", "en")
    assert (text, locale) == ("ಏನಿಲ್ಲ ಅವಾಗ ಆಯ್ತು. next ನಾ ಕೊಡ್ತೀನಿ.", "kn")
    # Once the gateway switched the call, the live stream listens in Kannada.
    stream = FakeStream()
    from types import SimpleNamespace

    rt.session = SimpleNamespace(
        stt=SimpleNamespace(_opts=SimpleNamespace(language="en-IN"), _streams={stream})
    )  # type: ignore[assignment]
    rt.brain.locale = "kn"
    rt.sync_stt_language()
    assert stream.options == [{"language": "kn-IN", "model": "saaras:v4", "mode": "codemix"}]
    assert rt.live_stt_language == "kn-IN" and rt.rescue.language == "kn-IN"  # type: ignore[union-attr]
    rt.sync_stt_language()  # nothing more to change
    assert len(stream.options) == 1


async def test_unsure_one_word_or_same_language_turns_keep_the_live_words() -> None:
    from eigen_voice.rescue import Heard

    for heard in (
        Heard("ಅಲ್ಲ.", "kn", 1.0),  # one word: too little to trust (10 Dec: "Baner" in Bengali)
        Heard("ನನಗೆ ಗೊತ್ತಿಲ್ಲ ಹೇಳಿ.", "kn", 0.6),  # not sure
        Heard("Mujhe Baner mein flat chahiye.", "hi", 1.0),  # Hindi: the live stream handles it
        Heard("I not call back sir.", "en", 0.99),
        None,
    ):
        rt = with_heard(heard)
        assert await rt.check_language("live words", "en") == ("live words", "en")
    # No check started for the turn: the live words as they are.
    rt = runtime(FakeGateway())
    assert await rt.check_language("live words", None) == ("live words", None)
