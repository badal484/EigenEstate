import array

from eigen_voice.audio_meter import AudioMeter


def frame(value: int, n: int = 480) -> bytes:
    return array.array("h", [value] * n).tobytes()


def test_silence_and_speech_levels_are_reported_every_few_seconds() -> None:
    m = AudioMeter(every_s=1.0)
    assert m.add(frame(0), 48000, 0.0) is None
    line = m.add(frame(0), 48000, 1.0)
    assert line is not None and "peak silent" in line and "2 frames" in line
    m.add(frame(3000), 48000, 1.5)
    line = m.add(frame(3000), 48000, 2.0)
    assert line is not None and "-21 dBFS" in line
