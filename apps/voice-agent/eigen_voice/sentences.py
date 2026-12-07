"""Sentence splitting for streaming speech: the same rules as splitSentences in @eigen/agent.

Each finished sentence is checked by the gateway and spoken while the model is still writing
the rest, so the caller hears the first sentence early.
"""

from __future__ import annotations

import re

_ABBREV = re.compile(r"\b(Rs|Dr|Mr|Mrs|Ms|No|St|approx|sq|ft)\.$", re.I)
_ENDERS = "!?।"


_CLAUSE_BREAKS = (",", ";", "—", "–")
_MIN_CLAUSE_CHARS = 28


class SentenceBuffer:
    def __init__(self, *, clause_split: bool = False) -> None:
        self._text = ""
        self._clause_split = clause_split
        self._first_emitted = False

    def push(self, delta: str) -> list[str]:
        """Adds streamed text; returns the sentences (or first clause) finished so far."""
        self._text += delta
        out: list[str] = []
        current = ""
        # A "." is only an end when we know the next character (not a digit: 1.25 crore).
        for i, ch in enumerate(self._text):
            current += ch
            nxt = self._text[i + 1] if i + 1 < len(self._text) else None
            if ch in _ENDERS:
                end = True
            elif ch == ".":
                end = nxt is not None and not nxt.isdigit() and not _ABBREV.search(current)
            elif (
                self._clause_split
                and not self._first_emitted
                and ch in _CLAUSE_BREAKS
                and nxt is not None
                and nxt.isspace()
                and len(current.strip()) >= _MIN_CLAUSE_CHARS
            ):
                end = True
            else:
                end = False
            if end:
                s = current.strip()
                if s:
                    out.append(s)
                    self._first_emitted = True
                current = ""
        self._text = current
        return out

    def flush(self) -> list[str]:
        rest = self._text.strip()
        self._text = ""
        return [rest] if rest else []


def split_sentences(text: str) -> list[str]:
    buf = SentenceBuffer()
    return buf.push(text) + buf.flush()
