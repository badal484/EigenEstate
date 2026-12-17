"""Short natural fillers while a slow tool runs ("ek second, main check karti hoon")."""

from __future__ import annotations

import random
import re
from collections.abc import Callable

#: A tool that takes longer than this gets a filler (same as FILLER_AFTER_MS in TS). A short
#: pause sounds like a person thinking; a filler after every quick lookup sounds scripted.
FILLER_AFTER_S = 0.55


class FillerPicker:
    """Picks a filler in the caller's language, never the same one twice in a row."""

    def __init__(
        self, fillers: dict[str, list[str]], rand: Callable[[], float] = random.random
    ) -> None:
        self._fillers = fillers
        self._rand = rand
        self.last: str | None = None

    def pick(self, locale: str) -> str | None:
        options_all = self._fillers.get(locale) or self._fillers.get("en") or []
        if not options_all:
            return None
        options = [f for f in options_all if f != self.last] or options_all[:1]
        choice = options[min(int(self._rand() * len(options)), len(options) - 1)]
        self.last = choice
        return choice


#: Words of a bare acknowledgement ("Great, Sir.", "Okay.", "Achha ji.") and the forms of
#: address that may come with it. Never "no", "not" or a question word: those carry meaning.
_ACK_WORDS = {
    "great", "okay", "ok", "sure", "right", "alright", "perfect", "wonderful", "excellent",
    "fine", "good", "got", "it", "i", "see", "understood", "noted", "absolutely", "lovely",
    "sir", "ma'am", "maam", "madam", "ji", "achha", "accha", "acha", "theek", "thik", "hai",
    "bilkul", "badhiya", "haan", "samajh", "gaya", "gayi",
    "अच्छा", "ठीक", "है", "जी", "बिल्कुल", "बढ़िया", "हाँ", "हां", "समझ", "गया", "गई", "गयी",
}  # fmt: skip

_ACK_SPLIT = re.compile(r"[\s,.!?।;:…\-]+")


def is_bare_ack(sentence: str) -> bool:
    """True for a sentence that only acknowledges ("Great, Sir.", "Got it.", "ठीक है जी।").

    Said right after a filler it is a second "got it" in a row (17 Dec call: "Got it." then
    "Great, Sir."), so the reply drops it and goes straight to its point.
    """
    words = [w for w in _ACK_SPLIT.split(sentence.strip().lower()) if w]
    return 0 < len(words) <= 4 and all(w in _ACK_WORDS for w in words)
