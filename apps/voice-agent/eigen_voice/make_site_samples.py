"""Makes the website's "Hear the advisor" samples with Sarvam text-to-speech (needs SARVAM_API_KEY).

Run from the repository root: pnpm site:voices
Uses the same Sarvam voices as live calls (DEFAULT_VOICES). Reads the sample text from
apps/site/src/content/voice-samples.json (fake demo data only), encodes each sample as a small
Opus file with ffmpeg and writes apps/site/public/voices/<id>.ogg plus manifest.json (durations).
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

from .make_apology import DEFAULT_VOICES
from .speech import to_sarvam

ROOT = Path(__file__).resolve().parents[3]
SAMPLES = ROOT / "apps" / "site" / "src" / "content" / "voice-samples.json"
OUT = ROOT / "apps" / "site" / "public" / "voices"
RATE = 24000


def encode(pcm: bytes, target: Path) -> None:
    """Raw 16-bit mono audio -> a small Opus file (32 kbit/s) with ffmpeg."""
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "sample.wav"
        with wave.open(str(wav), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(pcm)
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav)]
        subprocess.run([*cmd, "-c:a", "libopus", "-b:a", "32k", str(target)], check=True)


async def main() -> None:
    from livekit.plugins import sarvam

    if not os.environ.get("SARVAM_API_KEY"):
        raise SystemExit(
            "SARVAM_API_KEY is not set; no samples were made (the site shows 'Sample coming soon')."
        )
    OUT.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, dict[str, object]] = {}
    for sample in json.loads(SAMPLES.read_text("utf-8"))["samples"]:
        locale = sample["locale"]
        tts = sarvam.TTS(
            target_language_code=to_sarvam(locale),
            speaker=DEFAULT_VOICES.get(locale, "priya"),
            speech_sample_rate=RATE,
        )
        pcm = bytearray()
        async for audio in tts.synthesize(sample["text"]):
            pcm += bytes(audio.frame.data)
        file = f"{sample['id']}.ogg"
        await asyncio.to_thread(encode, bytes(pcm), OUT / file)
        seconds = len(pcm) / 2 / RATE
        manifest[sample["id"]] = {"file": file, "seconds": round(seconds, 1)}
        print(f"made {file} ({seconds:.1f} s)")
    (OUT / "manifest.json").write_text(json.dumps({"samples": manifest}, indent=2) + "\n", "utf-8")


if __name__ == "__main__":
    asyncio.run(main())
