"""Silence and call length rules, as plain logic with an injected clock (easy to test).

- After `prompt_after_s` of silence while the agent is listening: a gentle prompt.
- After `max_prompts` prompts with no answer: a polite goodbye and the call ends.
- One minute before the maximum call length: a polite warning; at the maximum: goodbye.
"""

from __future__ import annotations

from enum import Enum


class SilenceAction(Enum):
    NONE = "NONE"
    PROMPT = "PROMPT"
    END = "END"


class SilenceTracker:
    def __init__(self, prompt_after_s: float, max_prompts: int) -> None:
        self.prompt_after_s = prompt_after_s
        self.max_prompts = max_prompts
        self.prompts = 0
        self._listening_since: float | None = None

    def agent_listening(self, now: float) -> None:
        """The agent finished speaking and waits for the caller."""
        if self._listening_since is None:
            self._listening_since = now

    def busy(self) -> None:
        """Someone is talking or the agent is thinking: no silence clock."""
        self._listening_since = None

    def caller_spoke(self) -> None:
        self.prompts = 0
        self._listening_since = None

    def poll(self, now: float) -> SilenceAction:
        if self._listening_since is None:
            return SilenceAction.NONE
        if now - self._listening_since < self.prompt_after_s:
            return SilenceAction.NONE
        self._listening_since = None  # restarts once the prompt has been spoken
        if self.prompts >= self.max_prompts:
            return SilenceAction.END
        self.prompts += 1
        return SilenceAction.PROMPT


class LengthAction(Enum):
    NONE = "NONE"
    WARN = "WARN"
    END = "END"


class CallClock:
    WARN_BEFORE_S = 60.0

    def __init__(self, started_at: float, max_minutes: int) -> None:
        self.started_at = started_at
        self.max_s = max_minutes * 60.0
        self.warned = False
        self.ended = False

    def poll(self, now: float) -> LengthAction:
        elapsed = now - self.started_at
        if not self.ended and elapsed >= self.max_s:
            self.ended = True
            return LengthAction.END
        if not self.warned and elapsed >= self.max_s - self.WARN_BEFORE_S:
            self.warned = True
            return LengthAction.WARN
        return LengthAction.NONE
