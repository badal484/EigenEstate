"""Turning a checked sentence into what the speech engine reads, and choosing voices.

Amounts, dates, phone numbers and RERA numbers arrive from the tool gateway already in a
speakable form for the call's language (ADR 0035); the model is told to read those. Here we
only apply the company's pronunciation list and remove anything that should not be read aloud.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlencode

#: Our locale codes -> Sarvam BCP-47 codes (Odia is "od-IN" at Sarvam).
SARVAM_LANGUAGE = {
    "en": "en-IN", "hi": "hi-IN", "mr": "mr-IN", "gu": "gu-IN", "ta": "ta-IN", "te": "te-IN",
    "kn": "kn-IN", "bn": "bn-IN", "ml": "ml-IN", "pa": "pa-IN", "or": "od-IN",
}  # fmt: skip
_FROM_SARVAM = {v.lower(): k for k, v in SARVAM_LANGUAGE.items()}


#: Sarvam's speech-to-text model. Only saaras:v4 accepts key terms (project and place names
#: it should listen for); v3 refuses the whole call if any are sent.
STT_MODEL = "saaras:v4"
_MAX_KEYTERMS = 50
_MAX_KEYTERM_CHARS = 64
# Sarvam drops the connection above about 8 KB of encoded terms; keep a margin.
_MAX_KEYTERMS_BYTES = 7000


def stt_keyterms(pronunciations: Iterable[dict[str, Any]]) -> list[str] | None:
    """The company's pronunciation terms, cleaned to fit Sarvam's limits (never raises)."""
    terms: list[str] = []
    seen: set[str] = set()
    for p in pronunciations:
        term = p.get("term")
        if not isinstance(term, str):
            continue
        term = " ".join(term.split())
        if not term or len(term) > _MAX_KEYTERM_CHARS or term.lower() in seen:
            continue
        if len(urlencode({"keyterms": json.dumps([*terms, term])})) > _MAX_KEYTERMS_BYTES:
            break
        seen.add(term.lower())
        terms.append(term)
        if len(terms) == _MAX_KEYTERMS:
            break
    return terms or None


def to_sarvam(locale: str) -> str:
    return SARVAM_LANGUAGE.get(locale, "en-IN")


def stt_language(locale: str) -> str:
    """The language speech-to-text listens in for a call opened in `locale`.

    10 Dec (call 9d794978 and a test of each mode on phone-quality speech): with "unknown" the
    engine guessed the language of every utterance and wrote a one-word answer in the wrong
    script ("Baner." as বানের, "ஒரு வாய்"), so the advisor guessed "Chennai". Listening in
    English (en-IN) wrote English answers right and Hindi in Roman letters ("Mujhe Baner mein 2
    BHK flat chahiye"), which the model reads well. Calls a person set to another language
    listen in that language.
    """
    if locale in ("en", "hi"):
        return "en-IN"
    return to_sarvam(locale) or "en-IN"


def from_stt_language(code: str | None) -> str | None:
    """ "hi-IN" / "hi" / "od-IN" -> our locale code, or None when unknown."""
    if not code:
        return None
    c = code.lower()
    if c in _FROM_SARVAM:
        return _FROM_SARVAM[c]
    base = c.split("-")[0]
    if base == "od":
        return "or"
    return base if base in SARVAM_LANGUAGE else None


@dataclass(frozen=True)
class Pronunciation:
    term: str
    say: str


class Pronouncer:
    """Applies the per-company list ("Godrej Woods" -> "go-rej woods") before speech.

    Longer terms win, matching ignores case, and only whole words are replaced.
    """

    def __init__(self, items: list[Pronunciation]) -> None:
        ordered = sorted((i for i in items if i.term.strip()), key=lambda i: -len(i.term))
        self._items = [
            (re.compile(rf"(?<!\w){re.escape(i.term.strip())}(?!\w)", re.I), i.say) for i in ordered
        ]

    def apply(self, text: str) -> str:
        for pattern, say in self._items:
            text = pattern.sub(lambda _m, s=say: s, text)
        return text


_MARKDOWN = [
    (re.compile(r"\*\*|__|`"), ""),
    (re.compile(r"^\s*(?:[-*•]|\d+[.)])\s+", re.M), ""),
    (re.compile(r"\[UNSURE\]\s*"), ""),
    (re.compile(r"\b(\d+)\s*BHK\b", re.I), r"\1 B H K"),
    (re.compile(r"\bBHK\b", re.I), "B H K"),
    (re.compile(r"\bRERA\b"), "R E R A"),
    (re.compile(r"\bEMI\b"), "E M I"),
    (re.compile(r"\bOC\b"), "O C"),
    (re.compile(r"\bsq\.?\s*ft\.?\b", re.I), "square feet"),
    (re.compile(r"\s+"), " "),
]


@dataclass(frozen=True)
class TtsTuning:
    speed: float = 1.0
    warmth: str = "warm"
    pause_ms: int = 180


#: The script each language is written in (Unicode ranges). Marathi shares Devanagari with Hindi.
_SCRIPTS: list[tuple[str, tuple[str, ...], str]] = [
    ("\u0900-\u097f", ("hi", "mr"), "hi"),
    ("\u0980-\u09ff", ("bn",), "bn"),
    ("\u0a00-\u0a7f", ("pa",), "pa"),
    ("\u0a80-\u0aff", ("gu",), "gu"),
    ("\u0b00-\u0b7f", ("or",), "or"),
    ("\u0b80-\u0bff", ("ta",), "ta"),
    ("\u0c00-\u0c7f", ("te",), "te"),
    ("\u0c80-\u0cff", ("kn",), "kn"),
    ("\u0d00-\u0d7f", ("ml",), "ml"),
]


def locale_for_text(text: str, locale: str) -> str:
    """The language whose voice should read `text`.

    The call's language follows what the caller last said, but the advisor may answer in another
    language (a caller says "Hello" and the advisor answers in Hindi). An English voice reading
    Devanagari, or a Hindi voice reading Tamil, sounds like reading, so the script of the text
    decides: Devanagari keeps Hindi or Marathi (whichever the call is in, else Hindi) and another
    Indian script picks its language. Text in English letters keeps the call's language: Indian
    voices read English words well, and changing voice for every "Okay" sounds like two people.
    """
    for chars, locales, default in _SCRIPTS:
        if re.search(f"[{chars}]", text):
            return locale if locale in locales else default
    return locale


def tts_tuning_for(locale: str, speed: float = 1.0, warmth: str = "warm") -> TtsTuning:
    # A brisk phone pace (owner, 10 Dec: "talking too slow", then "Hi Deekshitha ji, Ram this
    # side, from PinClick" still slow at 1.1: 3.1 s with three small pauses, 2.5 s and none at
    # 1.25), then 11 Dec at 1.2: "Hi Priyanka ji, Ram this side, from PinClick ... too much
    # slow" (the line itself was the problem, shortened in prompt v18), then at 1.35: "make it
    # slow like real and confident": 1.25 at the company's normal speed, a little slower for
    # dense scripts, clamped to [0.75, 1.5].
    base = 1.15 if locale in {"ta", "te", "kn", "ml"} else 1.25
    clamped = max(0.75, min(1.5, round(speed * base, 2)))
    pause_ms = 220 if warmth == "calm" else 140 if warmth == "energetic" else 180
    return TtsTuning(speed=clamped, warmth=warmth, pause_ms=pause_ms)


def for_speech(text: str, pronouncer: Pronouncer | None = None) -> str:
    out = text
    for pattern, repl in _MARKDOWN:
        out = pattern.sub(repl, out)
    out = out.strip()
    return pronouncer.apply(out) if pronouncer else out


#: Sarvam text-to-speech models (ADR 0066). The voice name decides: v4 names always contain
#: "_" (<name>_<language>_<style>), v3 names never do. Keep in step with ttsModelForVoice in
#: packages/shared/src/voice-api.ts.
TTS_V4 = "bulbul:v4-flash"
TTS_V3 = "bulbul:v3"

#: The voice per language until a company picks its own (same as DEFAULT_VOICES in
#: packages/shared/src/voice-api.ts; the API normally sends resolved voices).
DEFAULT_VOICES = {
    "en": "roopa_en_conversational", "hi": "roopa_hi_conversational",
    "mr": "ishita_mr_conversational",
    "gu": "pooja_gu_customer", "kn": "chaitra_kn_conversation", "te": "kavitha_te_conversation",
    "bn": "roopa_bn_conversational", "ta": "kavitha", "ml": "kavitha", "pa": "simran",
    "or": "ishita",
}  # fmt: skip


#: Plivo Koyal voices (ADR 0069): our name -> (Plivo voice id, the voice's own language). Same
#: list as KOYAL_VOICES in packages/shared/src/voice-api.ts (a test checks they match).
KOYAL_MODEL = "koyal-v1"
KOYAL_VOICES: dict[str, tuple[str, str]] = {
    "koyal_ritika_hi": ("Hiqcy02wuf8a4sCMcdNO", "hi"),
    "koyal_meera_hi": ("6uWzc4xFj31t4jNJUaED", "hi"),
    "koyal_prerna_en": ("3gVUACYdS3ibtu8qPruB", "en-IN"),
    "koyal_nisha_en": ("H25SvwivznBqsIx1R7hX", "en-IN"),
    "koyal_sanika_mr": ("KCWPtNGDMOQ5bI9SiaIm", "mr"),
    "koyal_shravani_mr": ("WqKlYdzJonf6PWElzV6a", "mr"),
    "koyal_nandhini_ta": ("wDPugzmr5HSlFv9MaXk0", "ta"),
    "koyal_spoorthi_kn": ("Ba1rbMwhlf3aXyxKB99Q", "kn"),
    "koyal_bhavana_kn": ("iNhbJlZPe4LFctxRtJPD", "kn"),
    "koyal_ishani_bn": ("GKrPm1RIxbJRv4yYqAxX", "bn"),
    "koyal_debasmita_bn": ("cZncSKHriH32h4IKwAF1", "bn"),
}


def is_koyal_voice(voice: str) -> bool:
    return voice in KOYAL_VOICES


def koyal_language(voice: str, locale: str) -> str | None:
    """The voice's own language when the call is in it; otherwise None (Koyal detects it)."""
    own = KOYAL_VOICES[voice][1] if voice in KOYAL_VOICES else None
    return own if own and own.split("-")[0] == locale else None


def tts_model_for(voice: str) -> str:
    if is_koyal_voice(voice):
        return KOYAL_MODEL
    return TTS_V4 if "_" in voice else TTS_V3


def voice_for(locale: str, voices: dict[str, str], default: str = "priya") -> str:
    # Never borrow another language's voice: v4 voices speak one language each.
    return voices.get(locale) or DEFAULT_VOICES.get(locale) or default


def uses_koyal(voices: dict[str, str]) -> bool:
    return any(is_koyal_voice(v) for v in voices.values())


def tts_options(
    locale: str, voices: dict[str, str], speed: float = 1.0, koyal: bool = True
) -> dict[str, Any]:
    """Model, language, voice and pace, always changed together (Sarvam's option names; the
    speech router hands a Koyal voice to Koyal). Without Koyal (no Plivo keys) a Koyal voice is
    replaced by that language's Sarvam default."""
    speaker = voice_for(locale, voices)
    if is_koyal_voice(speaker) and not koyal:
        speaker = DEFAULT_VOICES.get(locale, "priya")
    return {
        "model": tts_model_for(speaker),
        "target_language_code": to_sarvam(locale),
        "speaker": speaker,
        "pace": tts_tuning_for(locale, speed).speed,
    }
