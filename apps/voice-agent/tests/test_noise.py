from eigen_voice.config import load_settings
from eigen_voice.noise import build_filter, filter_model


def test_off_by_default_so_the_caller_is_heard_as_the_line_carries_them():
    # 10 Dec: with "voices" a phone caller was heard as pure silence for a whole call.
    assert filter_model("", phone=True) is None
    assert filter_model("OFF", phone=True) is None
    assert build_filter("off", phone=True) is None
    assert load_settings({}).noise_filter == "off"


def test_voices_uses_the_phone_model_for_phone_callers():
    assert filter_model("voices", phone=True) == "BVCTelephony"
    assert filter_model("voices", phone=False) == "BVC"


def test_noise_only():
    assert filter_model("noise", phone=True) == "NC"
    assert load_settings({"VOICE_NOISE_FILTER": "noise"}).noise_filter == "noise"


def test_an_unknown_setting_falls_back_to_off():
    assert filter_model("krisp-max", phone=True) is None


def test_a_missing_plugin_never_stops_the_call(monkeypatch):
    import eigen_voice.noise as noise

    monkeypatch.setattr(noise, "load_plugin", lambda: None)
    assert noise.build_filter("voices", phone=True) is None
