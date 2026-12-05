"""Short natural fillers while a slow tool runs ("ek second, main check karti hoon")."""

from __future__ import annotations

import random
from collections.abc import Callable

#: A tool that takes longer than this gets a filler (same as FILLER_AFTER_MS in TS).
FILLER_AFTER_S = 0.7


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
