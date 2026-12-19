"""Records the advisor's voice as the caller heard it, not as it was made.

Speech is made faster than it is played, and a reply the caller talks over is stopped. The
recording used to take the audio where it was made, so it held whole sentences the caller never
heard: on 18 December calls the advisor seemed to talk over people for seconds when it had
stopped at once. This sits between the session and its audio output, keeps each piece of speech
and writes only the stretches the output reports as played, at the time they played.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from typing import Any

from livekit import rtc
from livekit.agents.voice import io

RATE = 16000


class PlayedAudio(io.AudioOutput):
    """`on_played(pcm16_mono_16k, started_at)` gets every stretch that really played."""

    def __init__(self, output: io.AudioOutput, on_played: Callable[[bytes, float], None]) -> None:
        super().__init__(
            label="PlayedAudio",
            next_in_chain=output,
            sample_rate=output.sample_rate,
            capabilities=io.AudioOutputCapabilities(pause=True),
        )
        self._on_played = on_played
        self._pcm = bytearray()
        self._format: tuple[int, int] | None = None
        self._started_at: float | None = None
        self._reported = False

    async def capture_frame(self, frame: rtc.AudioFrame) -> None:
        # Kept before it is handed on: a report about it may come while we wait.
        await super().capture_frame(frame)
        self._format = self._format or (frame.sample_rate, frame.num_channels)
        self._pcm += bytes(frame.data)
        if self.next_in_chain:
            await self.next_in_chain.capture_frame(frame)

    def flush(self) -> None:
        super().flush()
        if self.next_in_chain:
            self.next_in_chain.flush()

    def clear_buffer(self) -> None:
        if self.next_in_chain:
            self.next_in_chain.clear_buffer()

    def on_playback_started(self, *, created_at: float) -> None:
        super().on_playback_started(created_at=created_at)
        self._started_at = self._started_at or created_at

    def on_playback_progressed(self, *, started_at: float, offset: float, duration: float) -> None:
        super().on_playback_progressed(started_at=started_at, offset=offset, duration=duration)
        self._reported = True
        self._write(started_at, offset, duration)

    def on_playback_finished(
        self,
        *,
        playback_position: float,
        interrupted: bool,
        synchronized_transcript: str | None = None,
    ) -> None:
        super().on_playback_finished(
            playback_position=playback_position,
            interrupted=interrupted,
            synchronized_transcript=synchronized_transcript,
        )
        if not self._reported:  # an output that only says how far it got in the end
            self._write(self._started_at or time.time() - playback_position, 0.0, playback_position)
        self._pcm = bytearray()
        self._format = None
        self._started_at = None
        self._reported = False

    def _write(self, started_at: float, offset: float, duration: float) -> None:
        if self._format is None or duration <= 0:
            return
        rate, channels = self._format
        size = 2 * channels
        lo = round(offset * rate) * size
        hi = min(round((offset + duration) * rate) * size, len(self._pcm))
        if hi <= lo:
            return
        self._on_played(_to_16k_mono(bytes(self._pcm[lo:hi]), rate, channels), started_at)


def _to_16k_mono(pcm: bytes, rate: int, channels: int) -> bytes:
    frame = rtc.AudioFrame(
        data=pcm,
        sample_rate=rate,
        num_channels=channels,
        samples_per_channel=len(pcm) // (2 * channels),
    )
    frames = [frame]
    if rate != RATE:
        resampler = rtc.AudioResampler(rate, RATE, num_channels=channels)
        frames = [*resampler.push(frame), *resampler.flush()]
    data = b"".join(bytes(f.data) for f in frames)
    if channels == 1:
        return data
    step = 2 * channels
    return b"".join(data[i : i + 2] for i in range(0, len(data) - step + 1, step))


def record_played(session: Any, on_played: Callable[[bytes, float], None]) -> bool:
    """Puts PlayedAudio on the session's output; False when it has no audio (text mode)."""
    output = session.output.audio
    if output is None:
        return False
    if not isinstance(output, PlayedAudio):
        session.output.audio = PlayedAudio(output, on_played)
    return True
