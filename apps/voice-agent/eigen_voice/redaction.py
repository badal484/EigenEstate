"""Live guard for sensitive numbers a caller starts to say (Aadhaar, card numbers, OTPs, PINs).

The stored transcript is redacted again by the voice gateway (one home for the rules there);
this guard exists because speech arrives word by word: it lets the agent interrupt gently while
the caller is still speaking, and keeps the number out of the live transcript shown in the
room. Mirrors looksLikeSensitiveNumber in @eigen/agent.
"""

from __future__ import annotations

import re

_DIGIT_WORDS: dict[str, str] = {
    # English
    "zero": "0", "oh": "0", "one": "1", "two": "2", "three": "3", "four": "4", "five": "5",
    "six": "6", "seven": "7", "eight": "8", "nine": "9",
    # Hindi in Latin letters (Hinglish)
    "shunya": "0", "shoonya": "0", "ek": "1", "do": "2", "teen": "3", "char": "4", "chaar": "4",
    "paanch": "5", "panch": "5", "chhe": "6", "che": "6", "chhah": "6", "saat": "7", "sat": "7",
    "aath": "8", "nau": "9", "no": "9",
    # Hindi and Marathi in Devanagari
    "शून्य": "0", "एक": "1", "दो": "2", "तीन": "3", "चार": "4", "पांच": "5", "पाँच": "5",
    "छह": "6", "छः": "6", "सात": "7", "आठ": "8", "नौ": "9", "दोन": "2", "पाच": "5", "सहा": "6",
    "नऊ": "9",
}  # fmt: skip

_SENSITIVE_WORD = re.compile(
    r"aadha+r|adhar|\bcard\b|\bpan\b|\bpin\b|\botp\b|password|cvv|आधार|कार्ड|पिन|ओटीपी|पासवर्ड",
    re.I,
)
_RUN = re.compile(r"[\d][\d\s-]{2,}[\d]")
_TOKEN = re.compile(r"\S+")


def digit_words_to_digits(text: str) -> str:
    """ "four five six" -> "4 5 6" (only whole words that are digit names)."""

    def swap(m: re.Match[str]) -> str:
        word = m.group(0)
        bare = word.strip(".,!?।").lower()
        return _DIGIT_WORDS.get(bare, word)

    return _TOKEN.sub(swap, text)


def _runs(text: str) -> list[tuple[int, int, str]]:
    out = []
    for m in _RUN.finditer(text):
        digits = re.sub(r"[\s-]", "", m.group(0))
        out.append((m.start(), m.end(), digits))
    return out


def _is_sensitive_run(digits: str, has_word: bool) -> bool:
    if has_word and len(digits) >= 4:
        return True
    if len(digits) >= 13:  # card numbers
        return True
    # 12 digits that are not +91 followed by a mobile number: Aadhaar.
    return len(digits) == 12 and not re.match(r"^91[6-9]", digits)


def looks_like_sensitive_number(partial: str) -> bool:
    text = digit_words_to_digits(partial)
    has_word = bool(_SENSITIVE_WORD.search(partial))
    return any(_is_sensitive_run(d, has_word) for _, _, d in _runs(text))


def redact_live(text: str) -> tuple[str, bool]:
    """The text with sensitive digit runs replaced by "[number removed]"; True if any were."""
    converted = digit_words_to_digits(text)
    has_word = bool(_SENSITIVE_WORD.search(text))
    found = False
    out = []
    last = 0
    for start, end, digits in _runs(converted):
        if _is_sensitive_run(digits, has_word):
            out.append(converted[last:start])
            out.append("[number removed]")
            last = end
            found = True
    if not found:
        return text, False
    out.append(converted[last:])
    return "".join(out), True
