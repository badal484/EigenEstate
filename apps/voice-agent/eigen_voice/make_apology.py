"""Makes assets/apology/<locale>.wav with Sarvam text-to-speech (needs SARVAM_API_KEY).

Run: uv run python -m eigen_voice.make_apology
Never run in CI. The files are short recordings of the "apology" phrase in each language.
"""

from __future__ import annotations

import asyncio
import io
import json
import os
import wave
from pathlib import Path

from .apology import ASSETS
from .speech import to_sarvam

PHRASES = Path(__file__).resolve().parents[3] / "prompts" / "advisor" / "v1" / "voice" / "phrases"
DEFAULT_VOICES = {
    "en": "priya", "hi": "priya", "mr": "shreya", "gu": "kavya", "ta": "kavitha", "te": "kavya",
    "kn": "shreya", "bn": "ritu", "ml": "kavitha", "pa": "simran", "or": "ishita",
}  # fmt: skip


async def main() -> None:
    from livekit.plugins import sarvam

    if not os.environ.get("SARVAM_API_KEY"):
        raise SystemExit("SARVAM_API_KEY is not set; nothing was made.")
    ASSETS.mkdir(parents=True, exist_ok=True)
    for file in sorted(PHRASES.glob("*.json")):
        locale = file.stem
        text = json.loads(file.read_text("utf-8"))["apology"]
        tts = sarvam.TTS(
            target_language_code=to_sarvam(locale),
            speaker=DEFAULT_VOICES.get(locale, "priya"),
            speech_sample_rate=16000,
        )
        pcm = bytearray()
        async for audio in tts.synthesize(text):
            pcm += bytes(audio.frame.data)
        out = io.BytesIO()
        with wave.open(out, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(bytes(pcm))
        (ASSETS / f"{locale}.wav").write_bytes(out.getvalue())
        print(f"made {locale}.wav")


if __name__ == "__main__":
    asyncio.run(main())
