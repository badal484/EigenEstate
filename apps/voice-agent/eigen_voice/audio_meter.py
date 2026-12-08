"""How loud the caller's audio is, for the log (levels only: never words or audio).

A phone call where the agent hears nothing has two possible causes: the line delivers silence
(one-way audio at the provider) or our pipeline drops the sound. The meter tells them apart.
"""

from __future__ import annotations

import array
import math


class AudioMeter:
    def __init__(self, every_s: float = 5.0) -> None:
        self.every_s = every_s
        self._started: float | None = None
        self._frames = 0
        self._peak = 0
        self._sum_sq = 0.0
        self._samples = 0
        self.sample_rate = 0

    def add(self, pcm: bytes, sample_rate: int, now: float) -> str | None:
        """Adds 16-bit PCM; every `every_s` seconds returns a summary line for the log."""
        if self._started is None:
            self._started = now
        self.sample_rate = sample_rate
        arr = array.array("h")
        arr.frombytes(pcm[: len(pcm) - len(pcm) % 2])
        self._frames += 1
        if arr:
            self._peak = max(self._peak, max(abs(s) for s in arr))
            self._sum_sq += sum(s * s for s in arr)
            self._samples += len(arr)
        if now - self._started < self.every_s:
            return None
        line = self.summary()
        self._started, self._frames, self._peak, self._sum_sq, self._samples = now, 0, 0, 0.0, 0
        return line

    def summary(self) -> str:
        def dbfs(v: float) -> str:
            return f"{20 * math.log10(v / 32768):.0f} dBFS" if v > 0 else "silent"

        rms = math.sqrt(self._sum_sq / self._samples) if self._samples else 0.0
        return (
            f"caller audio: {self._frames} frames at {self.sample_rate} Hz, "
            f"peak {dbfs(self._peak)}, average {dbfs(rms)}"
        )
