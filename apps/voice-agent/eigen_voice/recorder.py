"""Call recording: caller on the left channel, agent on the right, 16 kHz WAV.

Each side is written one piece after the other, never by its arrival time alone: pieces arrive
with network jitter, in bursts, and several at once from a resampler, and placing each at its
own arrival time cut holes into speech and overwrote it (10 Dec call: about 2,900 clicks on the
caller's side in 2.5 minutes, heard as constant noise). The wall clock is used only to leave a
real pause (more than GAP_S after what is written), so both sides still line up. Recording stops
for good (and what was captured is thrown away) when the caller objects; the API also refuses
to store it then.
"""

from __future__ import annotations

import io
import wave
from array import array

RATE = 16000
# Arrival later than this after the written audio is a real pause, kept as silence.
GAP_S = 0.25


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
        due = max(0, int((at - self.started_at) * RATE))
        if due > self.max_samples or len(buf) > self.max_samples:
            return
        if due - len(buf) > int(GAP_S * RATE):
            buf.extend([0] * (due - len(buf)))
        samples = array("h")
        samples.frombytes(pcm16_mono_16k[: len(pcm16_mono_16k) - len(pcm16_mono_16k) % 2])
        buf.extend(samples)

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
