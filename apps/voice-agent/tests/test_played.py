"""The recording holds what the caller heard, not what was made (18 Dec calls)."""

from __future__ import annotations

from array import array

from livekit import rtc
from livekit.agents.voice import io

from eigen_voice.played import PlayedAudio


class Sink(io.AudioOutput):
    def __init__(self) -> None:
        super().__init__(
            label="sink", sample_rate=16000, capabilities=io.AudioOutputCapabilities(pause=True)
        )

    async def capture_frame(self, frame: rtc.AudioFrame) -> None:
        await super().capture_frame(frame)

    def flush(self) -> None:
        super().flush()

    def clear_buffer(self) -> None:
        pass


def second(value: int, rate: int = 16000) -> rtc.AudioFrame:
    return rtc.AudioFrame(
        data=array("h", [value] * rate).tobytes(),
        sample_rate=rate,
        num_channels=1,
        samples_per_channel=rate,
    )


def make() -> tuple[Sink, PlayedAudio, list[tuple[int, float]]]:
    sink, written = Sink(), []
    out = PlayedAudio(sink, lambda pcm, at: written.append((len(pcm) // 2, at)))
    return sink, out, written


async def test_a_reply_cut_off_at_once_leaves_only_what_was_heard() -> None:
    sink, out, written = make()
    for _ in range(3):
        await out.capture_frame(second(500))
    out.flush()
    sink.on_playback_progressed(started_at=100.0, offset=0.0, duration=0.25)
    sink.on_playback_finished(playback_position=0.25, interrupted=True)
    assert written == [(4000, 100.0)]


async def test_a_pause_and_the_rest_are_written_when_they_played() -> None:
    sink, out, written = make()
    await out.capture_frame(second(500))
    out.flush()
    sink.on_playback_progressed(started_at=10.0, offset=0.0, duration=0.4)
    sink.on_playback_progressed(started_at=12.0, offset=0.5, duration=0.5)
    sink.on_playback_finished(playback_position=1.0, interrupted=False)
    assert written == [(6400, 10.0), (8000, 12.0)]


async def test_a_reply_never_played_is_not_recorded_and_the_next_one_is() -> None:
    sink, out, written = make()
    await out.capture_frame(second(500))
    out.clear_buffer()
    sink.on_playback_finished(playback_position=0.0, interrupted=True)
    out.flush()
    await out.capture_frame(second(700))
    out.flush()
    sink.on_playback_started(created_at=50.0)
    sink.on_playback_finished(playback_position=1.0, interrupted=False)
    assert written == [(16000, 50.0)]
