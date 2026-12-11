"""How well the live speech-to-text heard a caller line (ADR 0086).

Owner, 11 Dec: "it didn't hear correct words from the client". Until now a wrong word was found
only by listening to the recording. Each caller line is heard a second time by Sarvam's batch
endpoint (the whole clip at once, so it has more context than the live stream, and it heard the
short answers the live stream dropped on 11 Dec) in the same language as the live stream, so
both come out in the same script. `compare` counts the words of that second listen and how many
the live line got wrong (word edit distance). Only those two numbers leave this module.

The second listen is not the truth either: the numbers are a strong hint, judged across many
lines, not a verdict on one.
"""

from __future__ import annotations

import unicodedata
from dataclasses import dataclass


def _word_char(ch: str) -> bool:
    """Letters, vowel signs and other marks (every script), digits and apostrophes; never
    punctuation such as the danda "।", which sits inside the Indian script blocks."""
    return ch == "'" or unicodedata.category(ch)[0] in "LMN"


def words(text: str) -> list[str]:
    """Lower case words without punctuation, in one Unicode form (so "हाँ" equals "हाँ")."""
    out: list[str] = []
    cur: list[str] = []
    for ch in unicodedata.normalize("NFC", text).lower():
        if _word_char(ch):
            cur.append(ch)
        elif cur:
            out.append("".join(cur))
            cur = []
    if cur:
        out.append("".join(cur))
    return out


@dataclass(frozen=True)
class Hearing:
    #: Words in the second listen (the reference).
    words: int
    #: Words the live line inserted, dropped or changed against it.
    edits: int

    @property
    def rate(self) -> float:
        return self.edits / self.words if self.words else 0.0


def edit_distance(a: list[str], b: list[str]) -> int:
    """Smallest number of word inserts, drops and changes turning `a` into `b`."""
    prev = list(range(len(b) + 1))
    for i, wa in enumerate(a, 1):
        cur = [i] + [0] * len(b)
        for j, wb in enumerate(b, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (wa != wb))
        prev = cur
    return prev[-1]


def compare(live: str, second: str) -> Hearing | None:
    """The live line against the second listen; None when the second listen heard nothing
    (nothing to judge by)."""
    ref = words(second)
    if not ref:
        return None
    return Hearing(len(ref), edit_distance(words(live), ref))
