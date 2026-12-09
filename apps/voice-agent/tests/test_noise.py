from eigen_voice.config import load_settings
from eigen_voice.noise import build_filter, filter_model


def test_default_removes_background_voices_with_the_phone_model_for_phone_callers():
    assert filter_model("voices", phone=True) == "BVCTelephony"
    assert filter_model("voices", phone=False) == "BVC"
    assert filter_model("", phone=True) == "BVCTelephony"


def test_noise_only_and_off():
    assert filter_model("noise", phone=True) == "NC"
    assert filter_model("OFF", phone=True) is None
    assert build_filter("off", phone=True) is None


def test_an_unknown_setting_falls_back_to_the_default():
    assert filter_model("krisp-max", phone=True) == "BVCTelephony"


def test_setting_comes_from_the_environment_with_voices_as_default():
    assert load_settings({}).noise_filter == "voices"
    assert load_settings({"VOICE_NOISE_FILTER": "noise"}).noise_filter == "noise"


def test_a_missing_plugin_never_stops_the_call(monkeypatch):
    import eigen_voice.noise as noise

    monkeypatch.setattr(noise, "load_plugin", lambda: None)
    assert noise.build_filter("voices", phone=True) is None
