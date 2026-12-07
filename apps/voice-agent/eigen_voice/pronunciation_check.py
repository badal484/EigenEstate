"""Speak-and-transcribe-back round-trip test for Indian pronunciations, numbers, and dates.

Run with:
  cd apps/voice-agent && uv run --env-file ../../.env python -m eigen_voice.pronunciation_check
"""

from __future__ import annotations

import asyncio
import base64
import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx


@dataclass(frozen=True)
class PronunciationCase:
    id: str
    locale: str
    voice: str
    model: str
    spoken_text: str
    expected_keywords: tuple[str, ...]


DEFAULT_CASES: tuple[PronunciationCase, ...] = (
    PronunciationCase(
        "pune_baner",
        "en-IN",
        "roopa_en_conversational",
        "bulbul:v4-flash",
        "Riverside Greens in Baner starts around seventy-three lakh.",
        ("riverside", "baner", "73", "seventy"),
    ),
    PronunciationCase(
        "money_lakh_crore_en",
        "en-IN",
        "roopa_en_conversational",
        "bulbul:v4-flash",
        "One crore twenty lakh for a three BHK in Wakad.",
        ("crore", "twenty", "wakad"),
    ),
    PronunciationCase(
        "date_en",
        "en-IN",
        "roopa_en_conversational",
        "bulbul:v4-flash",
        "Let us book Saturday twelfth January at eleven in the morning.",
        ("saturday", "january"),
    ),
    PronunciationCase(
        "hinglish_mix",
        "hi-IN",
        "roopa_hi_conversational",
        "bulbul:v4-flash",
        "बानेर में टू बीएचके का प्राइस लगभग पच्चीस लाख से शुरू होता है।",
        ("बानेर", "baner", "पच्चीस", "25"),
    ),
    PronunciationCase(
        "date_hi",
        "hi-IN",
        "shubh_hi_customer",
        "bulbul:v4-flash",
        "बारह जनवरी को सुबह ग्यारह बजे साइट विजिट पक्की कर दें?",
        ("जनवरी", "january", "ग्यारह", "11"),
    ),
)


def keyword_match(transcript: str, expected: tuple[str, ...]) -> bool:
    low = transcript.lower()
    return any(k.lower() in low for k in expected)


_OUT_PATH = Path(__file__).resolve().parents[3] / "docs" / "voice" / "pronunciation-roundtrip.json"


async def run_roundtrip(
    api_key: str, cases: tuple[PronunciationCase, ...] = DEFAULT_CASES
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    async with httpx.AsyncClient(timeout=20.0) as client:
        for c in cases:
            tts_resp = await client.post(
                "https://api.sarvam.ai/text-to-speech",
                headers={"api-subscription-key": api_key, "Content-Type": "application/json"},
                json={
                    "text": c.spoken_text,
                    "target_language_code": c.locale,
                    "model": c.model,
                    "speaker": c.voice,
                    "speech_sample_rate": 16000,
                    "output_audio_codec": "wav",
                },
            )
            tts_resp.raise_for_status()
            wav_bytes = base64.b64decode(tts_resp.json()["audios"][0])

            stt_resp = await client.post(
                "https://api.sarvam.ai/speech-to-text",
                headers={"api-subscription-key": api_key},
                data={"model": "saaras:v4", "mode": "codemix", "language_code": "unknown"},
                files={"file": (f"{c.id}.wav", wav_bytes, "audio/wav")},
            )
            stt_resp.raise_for_status()
            transcript = stt_resp.json().get("transcript", "")
            results.append(
                {
                    "id": c.id,
                    "locale": c.locale,
                    "voice": c.voice,
                    "spoken": c.spoken_text,
                    "transcribed": transcript,
                    "matched": keyword_match(transcript, c.expected_keywords),
                }
            )
    return results


async def main() -> None:
    api_key = os.environ.get("SARVAM_API_KEY", "")
    if not api_key:
        print("SARVAM_API_KEY not set; skipping live pronunciation round-trip.")
        return
    rows = await run_roundtrip(api_key)
    await asyncio.to_thread(
        _OUT_PATH.write_text, json.dumps(rows, indent=2, ensure_ascii=False) + "\n", "utf-8"
    )
    print(json.dumps(rows, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    asyncio.run(main())
