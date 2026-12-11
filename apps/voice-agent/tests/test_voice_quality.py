from eigen_voice.silence import is_backchannel, vad_thresholds
from eigen_voice.speech import for_speech, tts_tuning_for


def test_backchannel_detection():
    assert is_backchannel("haan")
    assert is_backchannel("जी")
    assert is_backchannel("ok.")
    assert not is_backchannel("Wait, what is the price in Wakad?")


def test_vad_thresholds():
    noisy = vad_thresholds("normal", "noisy")
    quiet = vad_thresholds("high", "quiet")
    assert noisy["energy_threshold"] > quiet["energy_threshold"]
    assert noisy["min_speech_ms"] > quiet["min_speech_ms"]


def test_speakable_abbreviations_and_tts_tuning():
    expected = "2 B H K flat with R E R A and 1200 square feet."
    assert for_speech("2 BHK flat with RERA and 1200 sq. ft.") == expected
    ta = tts_tuning_for("ta", speed=1.0, warmth="calm")
    assert ta.speed < tts_tuning_for("hi", speed=1.0).speed
    assert tts_tuning_for("hi", speed=1.0).speed == 1.35
    assert ta.pause_ms == 220
