import io
import wave
from array import array

from eigen_voice.recorder import RATE, CallRecorder


def pcm(value: int, seconds: float) -> bytes:
    return array("h", [value] * int(RATE * seconds)).tobytes()


def test_both_sides_line_up_by_time_in_a_stereo_wav() -> None:
    rec = CallRecorder(started_at=100.0)
    rec.add("caller", pcm(1000, 0.5), 100.0)
    rec.add("agent", pcm(-1000, 0.5), 101.0)
    with wave.open(io.BytesIO(rec.wav())) as w:
        assert w.getnchannels() == 2
        assert w.getframerate() == RATE
        frames = array("h", w.readframes(w.getnframes()))
    left, right = frames[0::2], frames[1::2]
    assert left[0] == 1000 and right[0] == 0
    assert right[RATE] == -1000  # one second in
    assert len(left) == int(RATE * 1.5)


def test_an_objection_throws_the_recording_away() -> None:
    rec = CallRecorder(started_at=0.0)
    rec.add("caller", pcm(5, 1), 0.0)
    rec.stop_and_discard()
    rec.add("caller", pcm(5, 1), 1.0)
    assert not rec.has_audio()


def side(rec: CallRecorder, index: int) -> array:
    with wave.open(io.BytesIO(rec.wav())) as w:
        frames = array("h", w.readframes(w.getnframes()))
    return frames[index::2]


def test_jittery_and_bursty_pieces_are_written_whole_without_holes() -> None:
    """10 Dec call: pieces placed at their arrival time overwrote each other and left holes."""
    rec = CallRecorder(started_at=0.0)
    piece = 0.02
    arrivals = []
    t = 0.0
    for i in range(100):
        t += piece
        # Network jitter of up to 15 ms, and every fifth piece arriving in a burst of three.
        arrivals.append(t - (0.015 if i % 3 == 0 else 0.0) if i % 5 else t + 0.04)
    for i, at in enumerate(arrivals):
        rec.add("caller", pcm(i + 1, piece), at)
    left = side(rec, 0)
    assert 0 not in left[int(0.02 * RATE) :]  # no holes inside the speech
    # Every piece is there, in order.
    n = int(RATE * piece)
    assert [left[len(left) - 100 * n + i * n] for i in range(100)] == list(range(1, 101))


def test_several_pieces_at_the_same_moment_follow_each_other() -> None:
    """A resampler gives several pieces for one input, all stamped with one time."""
    rec = CallRecorder(started_at=0.0)
    for v in (1, 2, 3):
        rec.add("agent", pcm(v, 0.01), 0.5)
    right = side(rec, 1)
    n = int(RATE * 0.01)
    assert right[int(0.5 * RATE)] == 1
    assert right[int(0.5 * RATE) + n] == 2
    assert right[int(0.5 * RATE) + 2 * n] == 3


def test_a_real_pause_stays_silent() -> None:
    rec = CallRecorder(started_at=0.0)
    rec.add("caller", pcm(7, 1.0), 0.0)
    rec.add("caller", pcm(9, 0.5), 3.0)  # two seconds of quiet, then more speech
    left = side(rec, 0)
    assert left[int(2.0 * RATE)] == 0
    assert left[int(3.0 * RATE)] == 9
