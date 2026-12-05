"""FAKE speech adapters: tests, CI and local use without Sarvam keys never call Sarvam.

- FakeTTS: a soft tone whose length follows the text (about 55 ms per character, capped), so
  timings, barge-in and recordings behave like real speech.
- FakeSTT: returns scripted caller lines in order (one per recognised utterance).
"""

from __future__ import annotations

import math
import struct
import uuid
from collections import deque

from livekit.agents import DEFAULT_API_CONNECT_OPTIONS, APIConnectOptions, stt, tts
from livekit.agents.language import LanguageCode
from livekit.agents.types import NOT_GIVEN, NotGivenOr
from livekit.agents.utils import AudioBuffer

SAMPLE_RATE = 16000


def tone_pcm(text: str, sample_rate: int = SAMPLE_RATE) -> bytes:
    seconds = min(0.3 + 0.055 * len(text), 12.0)
    n = int(seconds * sample_rate)
    amp = 1200  # quiet: a placeholder, not a voice
    return b"".join(
        struct.pack("<h", int(amp * math.sin(2 * math.pi * 220 * i / sample_rate)))
        for i in range(n)
    )


class FakeTTS(tts.TTS):
    def __init__(self) -> None:
        super().__init__(
            capabilities=tts.TTSCapabilities(streaming=False),
            sample_rate=SAMPLE_RATE,
            num_channels=1,
        )
        self.spoken: list[str] = []

    @property
    def model(self) -> str:
        return "fake-tts"

    @property
    def provider(self) -> str:
        return "fake"

    def synthesize(
        self, text: str, *, conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS
    ) -> tts.ChunkedStream:
        self.spoken.append(text)
        return _FakeChunkedStream(tts=self, input_text=text, conn_options=conn_options)


class _FakeChunkedStream(tts.ChunkedStream):
    async def _run(self, output_emitter: tts.AudioEmitter) -> None:
        output_emitter.initialize(
            request_id=str(uuid.uuid4()),
            sample_rate=SAMPLE_RATE,
            num_channels=1,
            mime_type="audio/pcm",
        )
        output_emitter.push(tone_pcm(self.input_text))
        output_emitter.flush()


class FakeSTT(stt.STT):
    def __init__(self, script: list[str] | None = None, language: str = "en") -> None:
        super().__init__(capabilities=stt.STTCapabilities(streaming=False, interim_results=False))
        self._script: deque[str] = deque(script or [])
        self._language = language

    @property
    def model(self) -> str:
        return "fake-stt"

    @property
    def provider(self) -> str:
        return "fake"

    def add(self, line: str) -> None:
        self._script.append(line)

    async def _recognize_impl(
        self,
        buffer: AudioBuffer,
        *,
        language: NotGivenOr[str] = NOT_GIVEN,
        conn_options: APIConnectOptions,
    ) -> stt.SpeechEvent:
        text = self._script.popleft() if self._script else ""
        return stt.SpeechEvent(
            type=stt.SpeechEventType.FINAL_TRANSCRIPT,
            alternatives=[
                stt.SpeechData(language=LanguageCode(self._language), text=text, confidence=1.0)
            ],
        )
