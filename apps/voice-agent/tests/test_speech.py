from eigen_voice.speech import (
    SARVAM_LANGUAGE,
    Pronouncer,
    Pronunciation,
    for_speech,
    from_stt_language,
    to_sarvam,
    voice_for,
)

LOCALES = ["en", "hi", "mr", "gu", "ta", "te", "kn", "bn", "ml", "pa", "or"]


def test_every_supported_language_has_a_sarvam_code() -> None:
    assert sorted(SARVAM_LANGUAGE) == sorted(LOCALES)
    assert to_sarvam("or") == "od-IN"
    assert to_sarvam("hi") == "hi-IN"
    assert to_sarvam("xx") == "en-IN"


def test_stt_language_codes_map_back() -> None:
    assert from_stt_language("hi-IN") == "hi"
    assert from_stt_language("od-IN") == "or"
    assert from_stt_language("ta") == "ta"
    assert from_stt_language("fr-FR") is None
    assert from_stt_language(None) is None


def test_pronunciation_list_is_applied_before_speech() -> None:
    p = Pronouncer(
        [
            Pronunciation("Godrej", "go-rej"),
            Pronunciation("Godrej Woods", "go-rej woods"),
            Pronunciation("Wakad", "waa-kad"),
        ]
    )
    assert p.apply("Visit godrej woods in Wakad.") == "Visit go-rej woods in waa-kad."
    assert p.apply("Godrej Properties") == "go-rej Properties"
    # Whole words only.
    assert p.apply("Wakadkar") == "Wakadkar"


def test_markdown_and_markers_are_not_read_aloud() -> None:
    assert for_speech("**Sky Villa** - ready `now`") == "Sky Villa - ready now"
    assert for_speech("- first\n- second") == "first second"
    assert for_speech("[UNSURE] Maybe.") == "Maybe."


def test_voice_per_language() -> None:
    voices = {"en": "priya", "ta": "kavitha"}
    assert voice_for("ta", voices) == "kavitha"
    assert voice_for("ml", voices) == "priya"
