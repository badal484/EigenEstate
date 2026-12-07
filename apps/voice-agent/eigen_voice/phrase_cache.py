"""Disk and memory cache for fixed voice phrases (greetings, fillers, apologies, goodbyes).

Pre-generating or caching fixed phrases per (voice, locale) allows instant playback without
waiting on a TTS round-trip.
"""

from __future__ import annotations

import hashlib
from pathlib import Path


class PhraseCache:
    def __init__(self, root: Path | None = None) -> None:
        self._root = root or (Path(__file__).resolve().parents[1] / "assets" / "phrase-cache")
        self._mem: dict[tuple[str, str, str], bytes] = {}

    @staticmethod
    def _key(text: str) -> str:
        return hashlib.sha256(text.strip().encode("utf-8")).hexdigest()[:16]

    def get(self, voice: str, locale: str, text: str) -> bytes | None:
        k = (voice, locale, self._key(text))
        if k in self._mem:
            return self._mem[k]
        path = self._root / voice / locale / f"{k[2]}.wav"
        if path.is_file():
            data = path.read_bytes()
            self._mem[k] = data
            return data
        return None

    def put(self, voice: str, locale: str, text: str, wav_bytes: bytes) -> Path:
        k = (voice, locale, self._key(text))
        self._mem[k] = wav_bytes
        path = self._root / voice / locale / f"{k[2]}.wav"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(wav_bytes)
        return path
