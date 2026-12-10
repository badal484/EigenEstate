"""Makes the website's "Hear the advisor" samples with Sarvam text-to-speech (needs SARVAM_API_KEY).

Run from the repository root: pnpm site:voices
Uses the same Sarvam voices as live calls (DEFAULT_VOICES). Reads the sample text from
apps/site/src/content/voice-samples.json (fake demo data only), encodes each sample as a small
AAC file with ffmpeg (plays in every browser, Safari included) and writes
apps/site/public/voices/<id>.m4a plus manifest.json (durations).
Never run in CI.
"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import tempfile
import wave
from pathlib import Path
from typing import Any

from .speech import DEFAULT_VOICES, tts_options

ROOT = Path(__file__).resolve().parents[3]
SAMPLES = ROOT / "apps" / "site" / "src" / "content" / "voice-samples.json"
OUT = ROOT / "apps" / "site" / "public" / "voices"
RATE = 24000
#: The male voice offered next to each language's default (a Sarvam bulbul:v3 voice).
MALE_VOICE = "shubh"


def encode(pcm: bytes, target: Path) -> None:
    """Raw 16-bit mono audio -> a small AAC file (48 kbit/s) with ffmpeg."""
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "sample.wav"
        with wave.open(str(wav), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(pcm)
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav)]
        subprocess.run([*cmd, "-c:a", "aac", "-b:a", "48k", str(target)], check=True)


async def main() -> None:
    import aiohttp
    from livekit.plugins import sarvam

    if not os.environ.get("SARVAM_API_KEY"):
        raise SystemExit(
            "SARVAM_API_KEY is not set; no samples were made (the site shows 'Sample coming soon')."
        )
    OUT.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, dict[str, object]] = {}
    # Outside a LiveKit job the plugin needs its own web session.
    async with aiohttp.ClientSession() as http:
        for sample in json.loads(SAMPLES.read_text("utf-8"))["samples"]:
            manifest[sample["id"]] = await make(sarvam, http, sample, DEFAULT_VOICES, "")
            # The same line in a male voice (Shubh speaks every language), for the voice switch.
            male = {sample["locale"]: MALE_VOICE}
            his = {**sample, "text": sample.get("textMale", sample["text"])}
            male_entry = await make(sarvam, http, his, male, f"-{MALE_VOICE}")
            manifest[sample["id"]]["male"] = male_entry
    (OUT / "manifest.json").write_text(json.dumps({"samples": manifest}, indent=2) + "\n", "utf-8")


async def make(
    sarvam: Any, http: Any, sample: dict[str, str], voices: dict[str, str], suffix: str
) -> dict[str, object]:
    locale = sample["locale"]
    opts = tts_options(locale, voices, koyal=False)
    tts = sarvam.TTS(**opts, speech_sample_rate=RATE, http_session=http)
    pcm = bytearray()
    async for audio in tts.synthesize(sample["text"]):
        pcm += bytes(audio.frame.data)
    file = f"{sample['id']}{suffix}.m4a"
    await asyncio.to_thread(encode, bytes(pcm), OUT / file)
    seconds = len(pcm) / 2 / RATE
    print(f"made {file} ({seconds:.1f} s, voice {opts['speaker']})")
    return {"file": file, "seconds": round(seconds, 1)}


if __name__ == "__main__":
    asyncio.run(main())
