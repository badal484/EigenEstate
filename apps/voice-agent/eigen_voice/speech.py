"""Turning a checked sentence into what the speech engine reads, and choosing voices.

Amounts, dates, phone numbers and RERA numbers arrive from the tool gateway already in a
speakable form for the call's language (ADR 0035); the model is told to read those. Here we
only apply the company's pronunciation list and remove anything that should not be read aloud.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

#: Our locale codes -> Sarvam BCP-47 codes (Odia is "od-IN" at Sarvam).
SARVAM_LANGUAGE = {
    "en": "en-IN", "hi": "hi-IN", "mr": "mr-IN", "gu": "gu-IN", "ta": "ta-IN", "te": "te-IN",
    "kn": "kn-IN", "bn": "bn-IN", "ml": "ml-IN", "pa": "pa-IN", "or": "od-IN",
}  # fmt: skip
_FROM_SARVAM = {v.lower(): k for k, v in SARVAM_LANGUAGE.items()}


def to_sarvam(locale: str) -> str:
    return SARVAM_LANGUAGE.get(locale, "en-IN")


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
    (re.compile(r"\s+"), " "),
]


def for_speech(text: str, pronouncer: Pronouncer | None = None) -> str:
    out = text
    for pattern, repl in _MARKDOWN:
        out = pattern.sub(repl, out)
    out = out.strip()
    return pronouncer.apply(out) if pronouncer else out


def voice_for(locale: str, voices: dict[str, str], default: str = "priya") -> str:
    return voices.get(locale) or voices.get("en") or default
