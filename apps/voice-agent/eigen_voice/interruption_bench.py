"""Interruption bench: does LiveKit's adaptive detector tell "haan ji" from a real interruption?

On real calls the advisor stops only after 0.5 s and two words heard by speech-to-text (the
"vad" mode: LiveKit turns its adaptive detector off for agents not hosted on LiveKit Cloud). This
plays synthetic phone callers saying listening sounds ("Haan ji.", "Hmm.") and real
interruptions ("Nahi nahi, suniye.") over the advisor's speech, through the adaptive detector,
and reports how each is judged and how fast. No room, no call, nobody is rung.

All speech is synthetic and fictional. Costs a few paise (Sarvam text-to-speech) and a little of
the LiveKit project's inference allowance.

  cd apps/voice-agent && uv run --env-file ../../.env python -m eigen_voice.interruption_bench
"""

from __future__ import annotations

import asyncio
import base64
import os
import time
from dataclasses import dataclass

import httpx
import numpy as np

from .phone_sim import pcm_from_wav

PHONE_RATE = 8000  # what a phone line carries
RATE = 16000  # what the detector receives
FRAME = RATE // 100  # 10 ms

#: (words, language, is it a real interruption?)
LINES: tuple[tuple[str, str, bool], ...] = (
    ("Haan ji.", "hi", False),
    ("Hmm.", "en", False),
    ("Achha.", "hi", False),
    ("Okay.", "en", False),
    ("Ji ji.", "hi", False),
    ("Right, right.", "en", False),
    ("Theek hai.", "hi", False),
    ("Yes, yes.", "en", False),
    ("Haan haan.", "hi", False),
    ("Uh huh.", "en", False),
    ("Nahi nahi, ek minute suniye.", "hi", True),
    ("Wait, I already told you that.", "en", True),
    ("Arey, maine budget bataya na abhi.", "hi", True),
    ("Sorry, I am busy right now, call me later.", "en", True),
    ("Ruko ruko, Whitefield nahi, Hebbal bola maine.", "hi", True),
    ("Excuse me, what is the price of that flat?", "en", True),
    ("Bhai, mujhe plot chahiye, flat nahi.", "hi", True),
    ("No, I am not interested, thank you.", "en", True),
    ("Ek second, meri wife se baat karo.", "hi", True),
    ("Hello? Can you hear me? Hello?", "en", True),
)


@dataclass
class Verdict:
    words: str
    real: bool
    said_interruption: bool
    #: Seconds from the start of their speech to the detector's answer.
    after_s: float | None


async def _tts(client: httpx.AsyncClient, key: str, text: str, lang: str) -> np.ndarray:
    r = await client.post(
        "https://api.sarvam.ai/text-to-speech",
        headers={"api-subscription-key": key, "Content-Type": "application/json"},
        json={
            "text": text,
            "target_language_code": f"{lang}-IN",
            "model": "bulbul:v3",
            "speaker": "shubh",
            "speech_sample_rate": PHONE_RATE,
        },
    )
    r.raise_for_status()
    pcm, rate = pcm_from_wav(base64.b64decode(r.json()["audios"][0]))
    assert rate == PHONE_RATE
    phone = np.frombuffer(pcm, dtype=np.int16).astype(np.float64)
    # Up to the detector's rate, as the agent's audio arrives from a phone line.
    t = np.arange(int(len(phone) * RATE / PHONE_RATE)) / RATE
    return np.interp(t, np.arange(len(phone)) / PHONE_RATE, phone).astype(np.int16)


async def judge(clips: list[tuple[str, bool, np.ndarray]]) -> list[Verdict]:
    from livekit import rtc
    from livekit.agents.inference.interruption import (
        AdaptiveInterruptionDetector,
        _AgentSpeechStartedSentinel,
        _OverlapSpeechEndedSentinel,
        _OverlapSpeechStartedSentinel,
    )
    from livekit.agents.utils import http_context

    out: list[Verdict] = []
    http_context._new_session_ctx()
    try:
        detector = AdaptiveInterruptionDetector()
        stream = detector.stream()
        events: asyncio.Queue = asyncio.Queue()

        async def read() -> None:
            async for ev in stream:
                await events.put(ev)

        reader = asyncio.create_task(read())
        silence = np.zeros(FRAME, dtype=np.int16)

        def frame(x: np.ndarray) -> rtc.AudioFrame:
            return rtc.AudioFrame(x.tobytes(), RATE, 1, len(x))

        for words, real, audio in clips:
            while not events.empty():
                events.get_nowait()
            stream.push_frame(_AgentSpeechStartedSentinel())
            for _ in range(100):  # the advisor talks for a second first
                stream.push_frame(frame(silence))
                await asyncio.sleep(0.01)
            started = time.time()
            stream.push_frame(
                _OverlapSpeechStartedSentinel(speech_duration=0.0, started_at=started)
            )
            first = None
            for i in range(0, len(audio), FRAME):
                piece = audio[i : i + FRAME]
                if len(piece) < FRAME:
                    piece = np.pad(piece, (0, FRAME - len(piece)))
                stream.push_frame(frame(piece))
                await asyncio.sleep(0.01)  # in real time, as on a call
                if first is None and not events.empty():
                    first = events.get_nowait()
            stream.push_frame(_OverlapSpeechEndedSentinel(ended_at=time.time()))
            if first is None:
                try:
                    first = await asyncio.wait_for(events.get(), timeout=2.0)
                except TimeoutError:
                    first = None
            out.append(
                Verdict(
                    words,
                    real,
                    bool(first and first.is_interruption),
                    round(first.detected_at - started, 2) if first else None,
                )
            )
        stream.end_input()
        reader.cancel()
        await stream.aclose()
    finally:
        await http_context._close_http_ctx()
    return out


async def main() -> None:
    key = os.environ.get("SARVAM_API_KEY", "")
    if not key or not os.environ.get("LIVEKIT_API_KEY"):
        raise SystemExit("SARVAM_API_KEY and LIVEKIT_API_KEY are needed (see .env.example).")
    async with httpx.AsyncClient(timeout=30) as client:
        clips = [(w, real, await _tts(client, key, w, lang)) for w, lang, real in LINES]
    rows = await judge(clips)
    print("| Caller says | Really | Detector | After |\n| --- | --- | --- | --- |")
    for r in rows:
        print(
            f"| {r.words} | {'interrupts' if r.real else 'listening'} | "
            f"{'interruption' if r.said_interruption else 'listening'} | "
            f"{r.after_s if r.after_s is not None else '-'} s |"
        )
    right = sum(r.real == r.said_interruption for r in rows)
    caught = [r.after_s for r in rows if r.real and r.said_interruption and r.after_s is not None]
    print(f"\nRight: {right} of {len(rows)}")
    if caught:
        print(f"Real interruptions caught after (median): {sorted(caught)[len(caught) // 2]} s")


if __name__ == "__main__":
    asyncio.run(main())
