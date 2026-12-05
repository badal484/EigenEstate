"""Pre-recorded apology per language, played when speech-to-text or text-to-speech breaks.

The files live in assets/apology/<locale>.wav (16-bit PCM). They are made with
`uv run python -m eigen_voice.make_apology` using Sarvam (needs SARVAM_API_KEY), from the
"apology" phrase in prompts/advisor/v1/voice/phrases. Until they exist, a soft two-note chime
plays instead, and the call still ends with a callback task for the team.
"""

from __future__ import annotations

import math
import struct
import wave
from collections.abc import AsyncIterator
from pathlib import Path

from livekit import rtc

ASSETS = Path(__file__).resolve().parent.parent / "assets" / "apology"
RATE = 16000
FRAME_MS = 20


def apology_path(locale: str) -> Path | None:
    for name in (locale, "en"):
        p = ASSETS / f"{name}.wav"
        if p.exists():
            return p
    return None


def chime_pcm() -> bytes:
    out = bytearray()
    for freq in (660.0, 520.0):
        n = int(0.35 * RATE)
        for i in range(n):
            fade = min(1.0, (n - i) / (0.1 * RATE))
            out += struct.pack("<h", int(2500 * fade * math.sin(2 * math.pi * freq * i / RATE)))
    return bytes(out)


def load_pcm(locale: str) -> tuple[bytes, int, int]:
    """(pcm16 bytes, sample rate, channels) of the apology for this language."""
    path = apology_path(locale)
    if path is None:
        return chime_pcm(), RATE, 1
    with wave.open(str(path), "rb") as w:
        return w.readframes(w.getnframes()), w.getframerate(), w.getnchannels()


async def apology_frames(locale: str) -> AsyncIterator[rtc.AudioFrame]:
    pcm, rate, channels = load_pcm(locale)
    per = int(rate * FRAME_MS / 1000) * channels * 2
    for i in range(0, len(pcm), per):
        chunk = pcm[i : i + per]
        if len(chunk) < per:
            chunk += b"\x00" * (per - len(chunk))
        yield rtc.AudioFrame(chunk, rate, channels, len(chunk) // (2 * channels))
