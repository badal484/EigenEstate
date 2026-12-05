"""Call recording: caller on the left channel, agent on the right, 16 kHz WAV.

Audio is placed by wall-clock time so both sides line up. Recording stops for good (and what
was captured is thrown away) when the caller objects; the API also refuses to store it then.
"""

from __future__ import annotations

import io
import wave
from array import array

RATE = 16000


class CallRecorder:
    def __init__(self, started_at: float, max_seconds: float = 3700.0) -> None:
        self.started_at = started_at
        self.max_samples = int(max_seconds * RATE)
        self._ch: dict[str, array[int]] = {"caller": array("h"), "agent": array("h")}
        self.stopped = False

    def add(self, side: str, pcm16_mono_16k: bytes, at: float) -> None:
        """Adds audio for one side, starting at wall-clock time `at`."""
        if self.stopped or side not in self._ch:
            return
        buf = self._ch[side]
        start = max(0, int((at - self.started_at) * RATE))
        if start > self.max_samples:
            return
        if len(buf) < start:
            buf.extend([0] * (start - len(buf)))
        samples = array("h")
        samples.frombytes(pcm16_mono_16k[: len(pcm16_mono_16k) - len(pcm16_mono_16k) % 2])
        # Overlap (late frames): later audio wins for its span.
        end = start + len(samples)
        if end > len(buf):
            buf.extend([0] * (end - len(buf)))
        buf[start:end] = samples

    def stop_and_discard(self) -> None:
        self.stopped = True
        for buf in self._ch.values():
            del buf[:]

    def has_audio(self) -> bool:
        return any(len(b) for b in self._ch.values())

    def wav(self) -> bytes:
        left, right = self._ch["caller"], self._ch["agent"]
        n = max(len(left), len(right))
        frames = array("h", [0] * (n * 2))
        frames[0 : len(left) * 2 : 2] = left
        frames[1 : len(right) * 2 : 2] = right
        out = io.BytesIO()
        with wave.open(out, "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(RATE)
            w.writeframes(frames.tobytes())
        return out.getvalue()
