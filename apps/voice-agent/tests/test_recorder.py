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
