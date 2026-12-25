"""Hearing bench: does Gemini hear a phone caller better than Sarvam's speech-to-text?

The "middle option" (owner, 25 Dec): Gemini hears the caller's own voice and replies in text,
which is checked and spoken by Sarvam as today. Before building it, this measures the one thing it
must win on: hearing names, places and amounts right. Synthetic callers (Sarvam voices, sent
through phone quality, 8 kHz) say lines like those on real calls ("connect me with your founder"
was heard as "Pande" on 25 Dec); Sarvam (saaras:v4, as on calls) and Gemini each write down what
they heard; each line has the words that must come through. No call, nobody is rung, all speech
is fictional. Costs a few paise (Sarvam) and a little Gemini quota.

  cd apps/voice-agent && uv run --env-file ../../.env python -m eigen_voice.hearing_bench
  BENCH_GEMINI_MODEL=gemini-3.1-flash-lite (default: VOICE_GEMINI_MODEL, as on calls)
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

import httpx
import numpy as np

from .phone_sim import pcm_from_wav
from .speech import STT_MODEL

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
    sarvam: Heard = field(default_factory=Heard)
    gemini: Heard = field(default_factory=Heard)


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
    sarvam_key = os.environ["SARVAM_API_KEY"]
    gemini_key = os.environ["GEMINI_API_KEY"]
    model = os.environ.get("BENCH_GEMINI_MODEL") or os.environ.get(
        "VOICE_GEMINI_MODEL", "gemini-3.1-flash-lite"
    )
    rows: list[Row] = []
    async with httpx.AsyncClient(timeout=60) as client:
        for line in LINES:
            audio = await phone_audio(client, sarvam_key, line)
            row = Row(line)
            row.sarvam = await sarvam_hears(client, sarvam_key, audio, line.lang)
            row.gemini = await gemini_hears(client, gemini_key, model, audio)
            rows.append(row)
            s, g = score(line, row.sarvam.text), score(line, row.gemini.text)
            print(f"[{line.lang}] {line.text}")
            for who, got, heard in (("Sarvam", s, row.sarvam), ("Gemini", g, row.gemini)):
                print(f"   {who} {got[0]}/{got[1]} {heard.ms:5d} ms  {heard.text or heard.error}")
            await asyncio.sleep(4.5)  # the free Gemini tier allows 15 requests a minute
    print(f"\nGemini model: {model}")
    for lang in ("en", "hi", "kn", None):
        sub = [r for r in rows if lang is None or r.line.lang == lang]
        for who in ("sarvam", "gemini"):
            got = [score(r.line, getattr(r, who).text) for r in sub if not getattr(r, who).error]
            ok, need = sum(a for a, _ in got), sum(b for _, b in got)
            ms = [getattr(r, who).ms for r in sub if not getattr(r, who).error]
            errs = sum(1 for r in sub if getattr(r, who).error)
            med = int(statistics.median(ms)) if ms else 0
            print(
                f"{lang or 'all':>3} {who:6}: {ok}/{need} key words heard"
                f" ({100 * ok // max(need, 1)}%), median {med} ms, {errs} failed"
            )
    audio = [r.gemini.audio_tokens for r in rows if r.gemini.audio_tokens]
    if audio:
        print(f"Gemini audio tokens per line: median {int(statistics.median(audio))}")


if __name__ == "__main__":
    asyncio.run(main())
