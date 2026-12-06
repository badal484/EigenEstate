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


def test_stt_keyterms_are_cleaned_to_fit_sarvam() -> None:
    from livekit.plugins.sarvam._utils import validate_keyterms

    from eigen_voice.speech import STT_MODEL, stt_keyterms

    assert stt_keyterms([]) is None
    raw = [
        {"term": "  Riverside   Greens "},
        {"term": "riverside greens"},
        {"term": ""},
        {"term": None},
        {"term": "x" * 65},
        {"term": "Baner"},
    ]
    assert stt_keyterms(raw) == ["Riverside Greens", "Baner"]
    # Many long Devanagari names: stays under Sarvam's size limit instead of failing the call.
    many = [{"term": f"गोदरेज वुड्स प्रोजेक्ट नंबर {i} बाणेर पुणे महाराष्ट्र"} for i in range(80)]
    terms = stt_keyterms(many)
    assert terms and len(terms) < 80
    # The plugin accepts exactly what we send, with the model we use.
    assert validate_keyterms(terms, STT_MODEL) == terms
    assert validate_keyterms(stt_keyterms(raw), STT_MODEL) == ["Riverside Greens", "Baner"]
