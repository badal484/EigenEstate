"""Hearing bench: which speech-to-text hears a phone caller best, and how fast?

The "middle option" (owner, 25 Dec): Gemini hears the caller's own voice and replies in text,
which is checked and spoken by Sarvam as today. Before building it, this measures the one thing it
must win on: hearing names, places and amounts right. Synthetic callers (Sarvam voices, sent
through phone quality, 8 kHz) say lines like those on real calls ("connect me with your founder"
was heard as "Pande" on 25 Dec); Sarvam (saaras:v4, as on calls) and Gemini each write down what
they heard; each line has the words that must come through. No call, nobody is rung, all speech
is fictional. Costs a few paise (Sarvam) and a little Gemini quota.

Hearers (BENCH_HEARERS, comma separated; default "sarvam,gemini"):
  sarvam       Sarvam's batch API, the whole turn at once (time: the request)
  gemini       Gemini hears the audio (BENCH_GEMINI_MODEL, default VOICE_GEMINI_MODEL)
  sarvam-live  Sarvam streaming exactly as calls use it (main.py), fed in real time
  plivo        Plivo's streaming speech-to-text (model mayna, owner 25 Dec), fed in real time;
               needs PLIVO_AUTH_ID and PLIVO_AUTH_TOKEN, so it runs on the server, never here
For the streaming ones the time is from the caller's last sound to the final words.

  cd apps/voice-agent && uv run --env-file ../../.env python -m eigen_voice.hearing_bench
"""

from __future__ import annotations

import asyncio
import base64
import io
import os
import re
import statistics
import time
import wave
from dataclasses import dataclass, field
from urllib.parse import urlencode

import aiohttp
import httpx
import numpy as np

from .phone_sim import pcm_from_wav
from .speech import STT_MODEL

FRAME_MS = 20
#: Silence after the line, so the hearer can tell the turn ended.
TAIL_S = 1.5
#: Plivo's settings as the owner gave them (25 Dec); the account id comes from the environment.
PLIVO_PARAMS = {
    "model": "mayna",
    "language": "multi",
    "mayna_languages": "en,hi,ta,kn",
    "encoding": "linear16",
    "sample_rate": "16000",
    "interim_results": "true",
    "vad_events": "true",
    "endpointing": "192",
}
PHONE_RATE = 8000
RATE = 16000
GEMINI = "https://generativelanguage.googleapis.com/v1beta/models"
ASK = (
    "This is one turn of an Indian phone caller talking to a real estate company. Write down "
    "exactly what they said, word for word: English words in English letters, Hindi words in "
    "Devanagari, Kannada words in Kannada script. Numbers as digits. Only the words, nothing else."
)


@dataclass
class Line:
    text: str
    lang: str
    speaker: str
    #: Each group must be heard: any one of its spellings counts.
    must: list[list[str]]


LINES: list[Line] = [
    Line("Connect me with your founder.", "en", "shubh", [["founder"]]),
    Line(
        "I don't want to talk with team members. I want to talk with the founder.",
        "en",
        "shubh",
        [["don't want", "do not want", "dont want"], ["founder"]],
    ),
    Line(
        "My budget is around one point five crore.",
        "en",
        "priya",
        [["1.5 crore", "one point five crore", "1.5 cr"]],
    ),
    Line(
        "I am looking for a three point five BHK in Whitefield.",
        "en",
        "rahul",
        [["3.5", "three point five"], ["whitefield"]],
    ),
    Line("Somewhere near Yelahanka or Hebbal side.", "en", "kavya", [["yelahanka"], ["hebbal"]]),
    Line(
        "Ready to move, not under construction.",
        "en",
        "shubh",
        [["ready to move"], ["not under construction"]],
    ),
    Line(
        "It's for investment, not for self use.",
        "en",
        "ritu",
        [["investment"], ["not for self"]],
    ),
    Line(
        "Call me back tomorrow after five in the evening.",
        "en",
        "rahul",
        [["tomorrow"], ["5", "five"], ["evening"]],
    ),
    Line(
        "Is it near Sarjapur Road or Electronic City?",
        "en",
        "priya",
        [["sarjapur"], ["electronic city"]],
    ),
    Line(
        "Around eighty lakhs, not more than ninety.",
        "en",
        "shubh",
        [["80", "eighty"], ["90", "ninety"], ["lakh"]],
    ),
    Line("मुझे आपके founder से बात करनी है।", "hi", "shubh", [["founder", "फाउंडर", "फ़ाउंडर"]]),
    Line(
        "Team member नहीं, मुझे founder से ही बात करनी है।",
        "hi",
        "rahul",
        [["नहीं", "nahi", "nahin"], ["founder", "फाउंडर", "फ़ाउंडर"]],
    ),
    Line(
        "Whitefield में 3 BHK चाहिए, budget डेढ़ करोड़ तक।",
        "hi",
        "priya",
        [["whitefield", "व्हाइटफील्ड", "वाइटफील्ड"], ["3", "तीन", "three"], ["डेढ़", "1.5", "डेढ"]],
    ),
    Line(
        "Ready to move चाहिए, under construction नहीं।",
        "hi",
        "kavya",
        [["ready to move", "रेडी टू मूव"], ["नहीं", "nahi"]],
    ),
    Line(
        "कल शाम पांच बजे के बाद call करना।",
        "hi",
        "shubh",
        [["कल"], ["शाम"], ["5", "पांच", "पाँच"]],
    ),
    Line(
        "Hebbal या Yelahanka के पास देख रहे हैं।",
        "hi",
        "ritu",
        [["hebbal", "हेब्बाल", "हेब्बल", "हेबल"], ["yelahanka", "येलहंका", "येलाहंका", "यलहंका"]],
    ),
    Line(
        "अपने लिए है, investment के लिए नहीं।",
        "hi",
        "rahul",
        [["अपने लिए"], ["investment", "इन्वेस्टमेंट", "इनवेस्टमेंट"], ["नहीं"]],
    ),
    Line(
        "Airport से pickup मिलेगा क्या site visit के लिए?",
        "hi",
        "priya",
        [["airport", "एयरपोर्ट"], ["pickup", "पिकअप", "pick up"], ["site visit", "साइट विजिट"]],
    ),
    Line("अस्सी लाख से ज़्यादा नहीं।", "hi", "kavya", [["80", "अस्सी"], ["लाख", "lakh"]]),
    Line(
        "Sarjapur Road पर 2 BHK का क्या rate है?",
        "hi",
        "shubh",
        [["sarjapur", "सरजापुर", "सर्जापुर"], ["2", "दो", "two"], ["rate", "रेट"]],
    ),
    Line(
        "ನನಗೆ ವೈಟ್‌ಫೀಲ್ಡ್‌ನಲ್ಲಿ ಮೂರು ಬಿಎಚ್‌ಕೆ ಬೇಕು.",
        "kn",
        "shubh",
        [["ವೈಟ್", "whitefield"], ["ಮೂರು", "3"]],
    ),
    Line("ಬಜೆಟ್ ಒಂದು ಕೋಟಿ ಐವತ್ತು ಲಕ್ಷ.", "kn", "kavya", [["ಕೋಟಿ", "crore"], ["ಐವತ್ತು", "50"]]),
    Line(
        "ನಾಳೆ ಸಂಜೆ ಐದು ಗಂಟೆಗೆ ಕಾಲ್ ಮಾಡಿ.",
        "kn",
        "rahul",
        [["ನಾಳೆ"], ["ಸಂಜೆ"], ["ಐದು", "5"]],
    ),
    Line("ಯಲಹಂಕ ಹತ್ತಿರ ನೋಡ್ತಾ ಇದ್ದೀನಿ.", "kn", "priya", [["ಯಲಹಂಕ", "yelahanka"]]),
    Line("ನಿಮ್ಮ ಫೌಂಡರ್ ಜೊತೆ ಮಾತಾಡಬೇಕು.", "kn", "shubh", [["ಫೌಂಡರ್", "founder"]]),
]


@dataclass
class Heard:
    text: str = ""
    ms: int = 0
    error: str = ""
    audio_tokens: int = 0
    tokens: int = 0


@dataclass
class Row:
    line: Line
    heard: dict[str, Heard] = field(default_factory=dict)


def norm(s: str) -> str:
    s = s.lower().replace("’", "'").replace("\u200c", "").replace("\u200d", "")
    return re.sub(r"\s+", " ", re.sub(r"[.,!?।;:\"()]", " ", s)).strip()


def score(line: Line, heard: str) -> tuple[int, int]:
    h = norm(heard)
    ok = sum(1 for group in line.must if any(norm(w) in h for w in group))
    return ok, len(line.must)


def wav(pcm16: np.ndarray, rate: int) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm16.astype(np.int16).tobytes())
    return out.getvalue()


async def phone_audio(client: httpx.AsyncClient, key: str, line: Line) -> bytes:
    """The line in a Sarvam voice at phone quality (8 kHz), then 16 kHz as the agent gets it."""
    r = await client.post(
        "https://api.sarvam.ai/text-to-speech",
        headers={"api-subscription-key": key, "Content-Type": "application/json"},
        json={
            "text": line.text,
            "target_language_code": f"{line.lang}-IN",
            "model": "bulbul:v3",
            "speaker": line.speaker,
            "speech_sample_rate": PHONE_RATE,
        },
    )
    r.raise_for_status()
    pcm, rate = pcm_from_wav(base64.b64decode(r.json()["audios"][0]))
    phone = np.frombuffer(pcm, dtype=np.int16).astype(np.float64)
    t = np.arange(int(len(phone) * RATE / rate)) / RATE
    return wav(np.interp(t, np.arange(len(phone)) / rate, phone), RATE)


async def sarvam_hears(client: httpx.AsyncClient, key: str, audio: bytes, lang: str) -> Heard:
    t0 = time.monotonic()
    r = await client.post(
        "https://api.sarvam.ai/speech-to-text",
        headers={"api-subscription-key": key},
        data={"model": STT_MODEL, "mode": "codemix", "language_code": f"{lang}-IN"},
        files={"file": ("turn.wav", audio, "audio/wav")},
    )
    ms = int((time.monotonic() - t0) * 1000)
    if r.status_code != 200:
        return Heard(ms=ms, error=f"HTTP {r.status_code}")
    return Heard(text=str(r.json().get("transcript", "")), ms=ms)


def pcm_of(audio: bytes) -> np.ndarray:
    pcm, _ = pcm_from_wav(audio)
    return np.frombuffer(pcm, dtype=np.int16)


def speech_end(pcm: np.ndarray) -> int:
    """The sample after the caller's last sound."""
    loud = np.nonzero(np.abs(pcm.astype(np.int32)) > 600)[0]
    return int(loud[-1]) + 1 if len(loud) else len(pcm)


class RealTime:
    """Feeds a line as a call would: 20 ms frames in real time, then a short silence."""

    def __init__(self, pcm: np.ndarray) -> None:
        tail = np.zeros(int(RATE * TAIL_S), dtype=np.int16)
        self.pcm = np.concatenate([pcm, tail])
        self.end = speech_end(pcm)
        self.ended_at: float | None = None

    async def frames(self):  # noqa: ANN201 (an async generator of bytes)
        step = RATE * FRAME_MS // 1000
        t0 = time.monotonic()
        for i, at in enumerate(range(0, len(self.pcm), step)):
            await asyncio.sleep(max(0.0, t0 + i * FRAME_MS / 1000 - time.monotonic()))
            yield self.pcm[at : at + step].tobytes()
            if self.ended_at is None and at + step >= self.end:
                self.ended_at = time.monotonic()

    def since_end(self, at: float | None) -> int:
        if at is None or self.ended_at is None:
            return 0
        return int((at - self.ended_at) * 1000)


async def sarvam_live_hears(
    session: aiohttp.ClientSession, key: str, audio: bytes, lang: str
) -> Heard:
    from livekit import rtc
    from livekit.agents import stt as lk_stt
    from livekit.plugins import sarvam

    feed = RealTime(pcm_of(audio))
    stt = sarvam.STT(
        language=f"{lang}-IN",
        model=STT_MODEL,
        mode="codemix",
        api_key=key,
        keyterms=None,
        high_vad_sensitivity=True,
        http_session=session,
    )
    stream = stt.stream()
    words: list[str] = []
    final_at: float | None = None

    async def listen() -> None:
        nonlocal final_at
        async for ev in stream:
            if ev.type == lk_stt.SpeechEventType.FINAL_TRANSCRIPT and ev.alternatives:
                words.append(ev.alternatives[0].text)
                if feed.ended_at is not None and final_at is None:
                    final_at = time.monotonic()

    listener = asyncio.create_task(listen())
    try:
        async for chunk in feed.frames():
            n = len(chunk) // 2
            stream.push_frame(
                rtc.AudioFrame(data=chunk, sample_rate=RATE, num_channels=1, samples_per_channel=n)
            )
        stream.end_input()
        await asyncio.wait_for(listener, timeout=10)
    except Exception as exc:  # noqa: BLE001 (a bench reports, never crashes)
        return Heard(error=type(exc).__name__)
    finally:
        listener.cancel()
        await stream.aclose()
    return Heard(text=" ".join(w for w in words if w).strip(), ms=feed.since_end(final_at))


async def plivo_hears(session: aiohttp.ClientSession, auth: tuple[str, str], audio: bytes) -> Heard:
    feed = RealTime(pcm_of(audio))
    url = f"wss://api.plivo.com/v1/Account/{auth[0]}/STT/Realtime/?{urlencode(PLIVO_PARAMS)}"
    words: list[str] = []
    final_at: float | None = None
    error = ""
    try:
        async with session.ws_connect(url, auth=aiohttp.BasicAuth(*auth), heartbeat=None) as ws:

            async def send() -> None:
                async for chunk in feed.frames():
                    await ws.send_bytes(chunk)
                await ws.send_str('{"type": "CloseStream"}')

            sender = asyncio.create_task(send())
            async for msg in ws:
                if msg.type != aiohttp.WSMsgType.TEXT:
                    continue
                j = msg.json()
                if j.get("type") == "error":
                    error = f"{j.get('code')} {j.get('message', '')[:80]}"
                    break
                if j.get("type") != "Results" or not j.get("is_final"):
                    continue
                alt = ((j.get("channel") or {}).get("alternatives") or [{}])[0]
                words.append(str(alt.get("transcript") or ""))
                if feed.ended_at is not None and final_at is None and alt.get("transcript"):
                    final_at = time.monotonic()
            sender.cancel()
    except Exception as exc:  # noqa: BLE001 (a bench reports, never crashes)
        return Heard(error=f"{type(exc).__name__} {str(exc)[:80]}")
    if error:
        return Heard(error=error)
    return Heard(text=" ".join(w for w in words if w).strip(), ms=feed.since_end(final_at))


async def gemini_hears(client: httpx.AsyncClient, key: str, model: str, audio: bytes) -> Heard:
    body = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"text": ASK},
                    {
                        "inlineData": {
                            "mimeType": "audio/wav",
                            "data": base64.b64encode(audio).decode(),
                        }
                    },
                ],
            }
        ],
        "generationConfig": {
            "maxOutputTokens": 200,
            "thinkingConfig": {"thinkingLevel": "minimal"},
        },
    }
    last = ""
    for attempt in range(6):
        t0 = time.monotonic()
        r = await client.post(
            f"{GEMINI}/{model}:generateContent", headers={"x-goog-api-key": key}, json=body
        )
        ms = int((time.monotonic() - t0) * 1000)
        if r.status_code in (429, 500, 503):
            last = f"HTTP {r.status_code}"
            await asyncio.sleep(5 * (attempt + 1))
            continue
        if r.status_code != 200:
            return Heard(ms=ms, error=f"HTTP {r.status_code}: {r.text[:120]}")
        j = r.json()
        parts = ((j.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
        text = " ".join(p.get("text", "") for p in parts if not p.get("thought"))
        meta = j.get("usageMetadata") or {}
        audio_tokens = sum(
            int(d.get("tokenCount") or 0)
            for d in meta.get("promptTokensDetails") or []
            if d.get("modality") == "AUDIO"
        )
        return Heard(
            text=text.strip(),
            ms=ms,
            audio_tokens=audio_tokens,
            tokens=int(meta.get("totalTokenCount") or 0),
        )
    return Heard(error=f"busy ({last})")


async def main() -> None:
    hearers = [h.strip() for h in os.environ.get("BENCH_HEARERS", "sarvam,gemini").split(",")]
    sarvam_key = os.environ["SARVAM_API_KEY"]
    model = os.environ.get("BENCH_GEMINI_MODEL") or os.environ.get(
        "VOICE_GEMINI_MODEL", "gemini-3.1-flash-lite"
    )
    plivo = (os.environ.get("PLIVO_AUTH_ID", ""), os.environ.get("PLIVO_AUTH_TOKEN", ""))
    if "plivo" in hearers and not all(plivo):
        raise SystemExit("plivo needs PLIVO_AUTH_ID and PLIVO_AUTH_TOKEN (run it on the server)")
    # Gemini's free tier allows 15 requests a minute, so with it the lines go one by one.
    together = asyncio.Semaphore(1 if "gemini" in hearers else 5)

    async with httpx.AsyncClient(timeout=60) as client, aiohttp.ClientSession() as session:

        async def hear(who: str, audio: bytes, lang: str) -> Heard:
            if who == "sarvam":
                return await sarvam_hears(client, sarvam_key, audio, lang)
            if who == "gemini":
                return await gemini_hears(client, os.environ["GEMINI_API_KEY"], model, audio)
            if who == "sarvam-live":
                return await sarvam_live_hears(session, sarvam_key, audio, lang)
            if who == "plivo":
                return await plivo_hears(session, plivo, audio)
            raise SystemExit(f"unknown hearer {who}")

        async def one(line: Line) -> Row:
            async with together:
                audio = await phone_audio(client, sarvam_key, line)
                row = Row(line)
                got = await asyncio.gather(*(hear(w, audio, line.lang) for w in hearers))
                row.heard = dict(zip(hearers, got, strict=True))
                if "gemini" in hearers:
                    await asyncio.sleep(4.5)
                return row

        rows = await asyncio.gather(*(one(line) for line in LINES))

    for row in rows:
        print(f"[{row.line.lang}] {row.line.text}")
        for who, heard in row.heard.items():
            ok, need = score(row.line, heard.text)
            print(f"   {who:11} {ok}/{need} {heard.ms:5d} ms  {heard.text or heard.error}")
    if "gemini" in hearers:
        print(f"\nGemini model: {model}")
    print()
    for lang in ("en", "hi", "kn", None):
        sub = [r for r in rows if lang is None or r.line.lang == lang]
        for who in hearers:
            fine = [r for r in sub if not r.heard[who].error]
            got = [score(r.line, r.heard[who].text) for r in fine]
            ok, need = sum(a for a, _ in got), sum(b for _, b in got)
            ms = [r.heard[who].ms for r in fine]
            med = int(statistics.median(ms)) if ms else 0
            slow = max(ms) if ms else 0
            print(
                f"{lang or 'all':>3} {who:11}: {ok}/{need} key words heard"
                f" ({100 * ok // max(need, 1)}%), median {med} ms, slowest {slow} ms,"
                f" {len(sub) - len(fine)} failed"
            )
    audio = [r.heard["gemini"].audio_tokens for r in rows if "gemini" in r.heard]
    if any(audio):
        print(f"Gemini audio tokens per line: median {int(statistics.median(audio))}")


if __name__ == "__main__":
    asyncio.run(main())
