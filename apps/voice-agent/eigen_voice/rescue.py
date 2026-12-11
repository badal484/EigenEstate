"""Second listen for short words the live speech-to-text drops.

Sarvam's streaming recogniser often returns nothing for a lone short answer ("Yes.", "Tell
me.", "Hello?"). 11 Dec call c421c5ab: the caller answered three times, clearly and loudly; the
live stream returned no words and the caller hung up. The same three clips sent to Sarvam's
batch endpoint came back as "Yeah.", "Tell me." and "Yes." in about 0.3 s each.

So the last seconds of the caller's audio are kept in memory (never written anywhere), and when
the voice detector heard the caller speak while the advisor waited, that piece is sent to the
batch endpoint at once. If the live words never come, the advisor answers what the batch
endpoint heard instead of saying "Yes, I'm here". This only moves speech: the words then go to
the gateway like any other caller turn.
"""

from __future__ import annotations

import io
import logging
import wave
from collections import deque

import httpx

from .speech import STT_MODEL

log = logging.getLogger("eigen.voice.rescue")

RATE = 16000
SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text"
#: Only short turns are listened to again: the live stream drops short answers, not sentences.
MAX_SPEECH_S = 4.0
#: The voice detector reports speech a little after it starts; take some audio before it.
LEAD_S = 0.6
TAIL_S = 0.2


class CallerAudio:
    """The last `keep_s` seconds of the caller's audio (16 kHz mono PCM), by arrival time."""

    def __init__(self, keep_s: float = 12.0) -> None:
        self.keep_s = keep_s
        self._frames: deque[tuple[float, bytes]] = deque()

    def add(self, pcm16_mono_16k: bytes, now: float) -> None:
        self._frames.append((now, pcm16_mono_16k))
        while self._frames and now - self._frames[0][0] > self.keep_s:
            self._frames.popleft()

    def clip(self, start: float, end: float) -> bytes:
        """Audio that arrived between `start` and `end` (monotonic seconds)."""
        return b"".join(pcm for at, pcm in self._frames if start <= at <= end)


def wav16k(pcm: bytes) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm[: len(pcm) - len(pcm) % 2])
    return out.getvalue()


class SpeechRescue:
    def __init__(
        self,
        api_key: str,
        language: str,
        client: httpx.AsyncClient | None = None,
        keep_s: float = 12.0,
    ) -> None:
        self.api_key = api_key
        self.language = language
        self.audio = CallerAudio(keep_s)
        self._client = client or httpx.AsyncClient(timeout=httpx.Timeout(4.0, connect=2.0))

    def add(self, pcm16_mono_16k: bytes, now: float) -> None:
        self.audio.add(pcm16_mono_16k, now)

    async def words(self, speech_start: float, speech_end: float) -> str:
        """What the caller said between the two times, or "" (never raises)."""
        if speech_end - speech_start > MAX_SPEECH_S:
            return ""
        pcm = self.audio.clip(speech_start - LEAD_S, speech_end + TAIL_S)
        if len(pcm) < int(0.2 * RATE) * 2:
            return ""
        try:
            r = await self._client.post(
                SARVAM_STT_URL,
                headers={"api-subscription-key": self.api_key},
                data={"model": STT_MODEL, "mode": "codemix", "language_code": self.language},
                files={"file": ("turn.wav", wav16k(pcm), "audio/wav")},
            )
            if r.status_code != 200:
                log.warning("second listen failed: HTTP %d", r.status_code)
                return ""
            text = r.json().get("transcript", "")
            return text.strip() if isinstance(text, str) else ""
        except Exception as e:  # a slow or failed request falls back to "Yes, I'm here"
            log.warning("second listen failed: %s", type(e).__name__)
            return ""

    async def aclose(self) -> None:
        await self._client.aclose()
