"""Disk and memory cache for fixed voice phrases (greetings, fillers, apologies, goodbyes).

Pre-generating or caching fixed phrases per (voice, locale) allows instant playback without
waiting on a TTS round-trip.
"""

from __future__ import annotations

import hashlib
import json
import os
import struct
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


class AudioCache:
    """Audio of whole lines the gateway marked as free of customer details (`StartInfo.cacheable`,
    owner 13 Dec: cost and speed). Keyed by the exact speech settings and the spoken text, so a
    different voice, language, speed or wording is generated again. Shared by the call processes
    on one machine through the disk; nothing here ever holds a customer's name or number."""

    MAX_CHARS = 400

    def __init__(self, root: Path) -> None:
        self._root = root

    @staticmethod
    def key(settings: object, text: str) -> str:
        raw = json.dumps([settings, text.strip()], sort_keys=True, ensure_ascii=False, default=str)
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]

    def get(self, key: str) -> tuple[int, int, bytes] | None:
        """(sample rate, channels, 16-bit PCM) or None."""
        path = self._root / f"{key}.pcm"
        try:
            raw = path.read_bytes()
        except OSError:
            return None
        if len(raw) < 8:
            return None
        rate, channels = struct.unpack("<II", raw[:8])
        return rate, channels, raw[8:]

    def put(self, key: str, rate: int, channels: int, pcm: bytes) -> None:
        if not pcm:
            return
        self._root.mkdir(parents=True, exist_ok=True)
        tmp = self._root / f"{key}.tmp{os.getpid()}"
        tmp.write_bytes(struct.pack("<II", rate, channels) + pcm)
        tmp.replace(self._root / f"{key}.pcm")  # atomic: a reader never sees half a file
