import re
from pathlib import Path

from eigen_voice.speech import (
    DEFAULT_VOICES,
    SARVAM_LANGUAGE,
    Pronouncer,
    Pronunciation,
    for_speech,
    from_stt_language,
    to_sarvam,
    tts_model_for,
    tts_options,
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
    voices = {"en": "neha_en_customer", "ta": "kavitha"}
    assert voice_for("ta", voices) == "kavitha"
    # Never another language's voice: Malayalam gets its own default, not the English one.
    assert voice_for("ml", voices) == DEFAULT_VOICES["ml"]


def test_voice_name_decides_the_model() -> None:
    assert tts_model_for("ritu_hi_customer_warm") == "bulbul:v4-flash"
    assert tts_model_for("priya") == "bulbul:v3"
    opts = tts_options("hi", {}, speed=1.0)
    assert opts == {
        "model": "bulbul:v4-flash",
        "target_language_code": "hi-IN",
        "speaker": "roopa_hi_conversational",
        "pace": 1.25,
    }
    # Tamil stays on v3 and speaks a little slower; pace stays inside Sarvam's limits.
    ta = tts_options("ta", {}, speed=2.0)
    assert ta["model"] == "bulbul:v3" and ta["target_language_code"] == "ta-IN"
    assert 0.5 <= ta["pace"] <= 1.5


def test_default_voices_exist_at_sarvam_and_match_the_api() -> None:
    from typing import get_args

    from livekit.plugins.sarvam.models import BULBUL_V4_FLASH_SPEAKERS, SarvamTTSSpeakers

    assert sorted(DEFAULT_VOICES) == sorted(LOCALES)
    for locale, voice in DEFAULT_VOICES.items():
        if tts_model_for(voice) == "bulbul:v4-flash":
            assert voice in BULBUL_V4_FLASH_SPEAKERS, voice
            lang = "od" if locale == "or" else locale
            assert f"_{lang}_" in voice or f"_{lang}hi_" in voice, voice
        else:
            assert voice in get_args(SarvamTTSSpeakers), voice
    ts = (Path(__file__).resolve().parents[3] / "packages/shared/src/voice-api.ts").read_text()
    block = ts[ts.index("export const DEFAULT_VOICES") :]
    block = block[: block.index("};")]
    api = dict(re.findall(r'(\w+): "([\w]+)"', block))
    assert api == DEFAULT_VOICES
    # Every v4 voice offered in Voice settings exists at Sarvam and speaks its own language.
    offered = ts[ts.index("export const SARVAM_V4_VOICES") :]
    offered = offered[: offered.index("};")]
    for locale, names in re.findall(r"(\w+): \[([^\]]*)\]", offered):
        for name in re.findall(r'"([\w]+)"', names):
            assert name in BULBUL_V4_FLASH_SPEAKERS, name
            # Hinglish (enhi) voices speak both Hindi and English.
            hinglish = locale in ("hi", "en") and "_enhi_" in name
            assert f"_{locale}_" in name or f"_{locale}hi_" in name or hinglish, name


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


def test_the_script_of_a_reply_picks_its_voice() -> None:
    from eigen_voice.speech import locale_for_text

    # The caller said "Hello" (English) and the advisor answers in Hindi: the Hindi voice reads it.
    assert locale_for_text("जी, Baner में 2 BHK का price लगभग तिहत्तर लाख है।", "en") == "hi"
    # Marathi is also Devanagari: a Marathi call keeps its own voice.
    assert locale_for_text("नमस्कार, कसे आहात?", "mr") == "mr"
    assert locale_for_text("வணக்கம்", "en") == "ta"
    # English letters keep the call's language (no voice change for every "Okay").
    assert locale_for_text("Okay, got it.", "hi") == "hi"
    assert locale_for_text("Okay, got it.", "en") == "en"


def test_english_and_hindi_defaults_are_the_same_person() -> None:
    assert DEFAULT_VOICES["en"].split("_")[0] == DEFAULT_VOICES["hi"].split("_")[0]


def test_speech_to_text_listens_in_one_language_never_unknown() -> None:
    """10 Dec: "unknown" wrote "Baner." in Bengali script and the advisor guessed Chennai."""
    from eigen_voice.speech import stt_language

    assert stt_language("en") == "en-IN"
    assert stt_language("hi") == "en-IN"  # Hindi arrives in Roman letters, read well
    assert stt_language("mr") == "mr-IN"
    assert stt_language("ta") == "ta-IN"
    assert stt_language("xx") == "en-IN"
