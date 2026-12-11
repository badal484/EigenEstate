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
from dataclasses import dataclass

import httpx

from .speech import STT_MODEL, from_stt_language

log = logging.getLogger("eigen.voice.rescue")

RATE = 16000
SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text"
#: Only short turns are listened to again: the live stream drops short answers, not sentences.
MAX_SPEECH_S = 4.0
#: The voice detector reports speech a little after it starts; take some audio before it.
LEAD_S = 0.6
TAIL_S = 0.2
#: A turn's language is checked for turns up to this long (Sarvam's batch limit is 30 s).
MAX_TURN_S = 15.0


@dataclass(frozen=True)
class Heard:
    """What the batch endpoint heard in a turn, in the language it detected."""

    text: str
    locale: str
    probability: float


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
        keep_s: float = 20.0,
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
        body = await self._ask(speech_start, speech_end, self.language)
        text = body.get("transcript", "") if body else ""
        return text.strip() if isinstance(text, str) else ""

    async def turn_words(self, turn_start: float, turn_end: float) -> str:
        """A whole caller turn heard again in the live stream's language (same script), for the
        hearing measure (hearing.py); "" when too long, failed or silent. Never raises."""
        if turn_end - turn_start > MAX_TURN_S:
            return ""
        body = await self._ask(turn_start, turn_end, self.language)
        text = body.get("transcript", "") if body else ""
        return text.strip() if isinstance(text, str) else ""

    async def identify(self, turn_start: float, turn_end: float) -> Heard | None:
        """The turn's language and words in its own script (Sarvam detects the language), or
        None. 11 Dec call 136d04d5: Kannada answers came from the English live stream as
        "Haa kodteeni. Alla"; the batch endpoint returned kn-IN (0.89 to 1.0) in Kannada
        script, and en-IN (0.99) for the caller's English sentence."""
        if turn_end - turn_start > MAX_TURN_S:
            return None
        body = await self._ask(turn_start, turn_end, "unknown")
        if not body:
            return None
        text = body.get("transcript")
        code = body.get("language_code")
        locale = from_stt_language(code) if isinstance(code, str) else None
        prob = body.get("language_probability")
        if not isinstance(text, str) or not text.strip() or locale is None:
            return None
        return Heard(text.strip(), locale, float(prob) if isinstance(prob, (int, float)) else 0.0)

    async def _ask(self, start: float, end: float, language: str) -> dict[str, object] | None:
        pcm = self.audio.clip(start - LEAD_S, end + TAIL_S)
        if len(pcm) < int(0.2 * RATE) * 2:
            return None
        try:
            r = await self._client.post(
                SARVAM_STT_URL,
                headers={"api-subscription-key": self.api_key},
                data={"model": STT_MODEL, "mode": "codemix", "language_code": language},
                files={"file": ("turn.wav", wav16k(pcm), "audio/wav")},
            )
            if r.status_code != 200:
                log.warning("second listen failed: HTTP %d", r.status_code)
                return None
            body = r.json()
            return body if isinstance(body, dict) else None
        except Exception as e:  # a slow or failed request changes nothing
            log.warning("second listen failed: %s", type(e).__name__)
            return None

    async def aclose(self) -> None:
        await self._client.aclose()
