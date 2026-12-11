"""Silence and call length rules, as plain logic with an injected clock (easy to test).

- After `prompt_after_s` of silence while the agent is listening: a gentle prompt.
- After `max_prompts` prompts with no answer: a polite goodbye and the call ends.
- One minute before the maximum call length: a polite warning; at the maximum: goodbye.
"""

from __future__ import annotations

import re
from enum import Enum


class SilenceAction(Enum):
    NONE = "NONE"
    PROMPT = "PROMPT"
    END = "END"
    HOLD_END = "HOLD_END"


class SilenceTracker:
    def __init__(self, prompt_after_s: float, max_prompts: int, hold_s: float = 60.0) -> None:
        self.prompt_after_s = prompt_after_s
        self.max_prompts = max_prompts
        self.hold_s = hold_s
        self.prompts = 0
        self._listening_since: float | None = None
        self._hold_started_at: float | None = None

    @property
    def holding(self) -> bool:
        return self._hold_started_at is not None

    def start_hold(self, now: float) -> None:
        """Enter call-screener hold mode: suppress silence prompts until a person speaks."""
        self._hold_started_at = now
        self.prompts = 0
        self._listening_since = None

    def end_hold(self) -> None:
        """Leave call-screener hold mode (a real person answered)."""
        self._hold_started_at = None
        self.prompts = 0
        self._listening_since = None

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

    def quiet_for(self, now: float) -> float:
        """Seconds the caller has been quiet while the agent listens (0 if not listening)."""
        return 0.0 if self._listening_since is None else now - self._listening_since

    def poll(self, now: float) -> SilenceAction:
        if self._hold_started_at is not None:
            if now - self._hold_started_at >= self.hold_s:
                self._hold_started_at = None
                return SilenceAction.HOLD_END
            return SilenceAction.NONE
        if self._listening_since is None:
            return SilenceAction.NONE
        if now - self._listening_since < self.prompt_after_s:
            return SilenceAction.NONE
        self._listening_since = None  # restarts once the prompt has been spoken
        if self.prompts >= self.max_prompts:
            return SilenceAction.END
        self.prompts += 1
        return SilenceAction.PROMPT


class NotHeardTracker:
    """The caller spoke but no words came through (10 Dec call 9b83c0c9: four short "Hello?"s
    that the live speech-to-text never returned, so the advisor waited in silence and the
    caller hung up). After the caller stops, if no words arrived within `wait_s`, `poll`
    returns 1 for the first time ("Yes, I'm here" and the last question again), 2 for the
    second ("not clear, please say it again"), and then 0: the silence prompts take over.
    Any real words reset the count.
    """

    def __init__(self, wait_s: float = 1.5, min_speech_s: float = 0.3, max_prompts: int = 2):
        self.wait_s = wait_s
        self.min_speech_s = min_speech_s
        self.max_prompts = max_prompts
        self.streak = 0
        self._started: float | None = None
        self._words = False
        self._ended_at: float | None = None
        #: When the last counted speech started and ended (for a second listen).
        self.last_span: tuple[float, float] | None = None

    def speech_started(self, now: float) -> None:
        self._started = now
        self._words = False
        self._ended_at = None

    def speech_ended(self, now: float, counts: bool = True) -> None:
        if counts and self._started is not None and now - self._started >= self.min_speech_s:
            self._ended_at = now
            self.last_span = (self._started, now)
        self._started = None

    def words_heard(self) -> None:
        self._words = True
        self._ended_at = None
        self.streak = 0

    def poll(self, now: float, agent_listening: bool) -> int:
        if self._ended_at is None or now - self._ended_at < self.wait_s:
            return 0
        self._ended_at = None
        if self._words or not agent_listening:
            return 0
        self.streak += 1
        return self.streak if self.streak <= self.max_prompts else 0


class StuckAction(Enum):
    NONE = "NONE"
    #: The advisor has been "thinking" far too long: drop that reply and ask again.
    THINKING = "THINKING"
    #: The caller has been "speaking" for a long time but no new words came: line noise holds
    #: the turn open. Words came first: answer them.
    CALLER_HELD = "CALLER_HELD"
    #: The same with no words at all this turn: ask them to say it again.
    CALLER_NO_WORDS = "CALLER_NO_WORDS"


class StuckWatch:
    """Owner, 11 Dec: "sometimes it makes the whole AI silent in whole duration".

    The silence prompts run only while the advisor is listening and the caller is quiet. Two
    states fall outside that and could last for the rest of the call:

    - the advisor stays "thinking" (a reply that never comes out after the caller talked over
      the last one, a stalled request), and
    - the caller stays "speaking" because noise on the line keeps the voice detector on, so the
      turn never ends and no reply is ever made, while no new words arrive.

    `poll` says when either has gone on too long; each fires once per stretch.
    """

    def __init__(
        self, thinking_s: float = 14.0, caller_s: float = 10.0, words_quiet_s: float = 2.5
    ) -> None:
        self.thinking_s = thinking_s
        self.caller_s = caller_s
        self.words_quiet_s = words_quiet_s
        self._thinking_since: float | None = None
        self._caller_since: float | None = None
        self._last_words: float | None = None

    def agent(self, state: str, now: float) -> None:
        self._thinking_since = now if state == "thinking" else None

    def caller(self, state: str, now: float) -> None:
        if state == "speaking":
            if self._caller_since is None:
                self._caller_since = now
        else:
            self._caller_since = None

    def words(self, now: float) -> None:
        self._last_words = now

    def words_this_turn(self) -> bool:
        """Words came while the caller has been speaking this time."""
        since = self._caller_since
        return since is not None and self._last_words is not None and self._last_words >= since

    def poll(self, now: float) -> StuckAction:
        if self._thinking_since is not None and now - self._thinking_since >= self.thinking_s:
            self._thinking_since = now  # at most once per stretch
            return StuckAction.THINKING
        since = self._caller_since
        if since is not None and now - since >= self.caller_s:
            words = self.words_this_turn()
            last = self._last_words if words and self._last_words is not None else since
            if now - last >= self.words_quiet_s:
                self._caller_since = now
                return StuckAction.CALLER_HELD if words else StuckAction.CALLER_NO_WORDS
        return StuckAction.NONE


def last_sentence(text: str) -> str:
    """The last sentence of a line ("... Is this a good time to talk?" -> that question)."""
    parts = [p.strip() for p in re.split(r"(?<=[.!?।])\s+", text.strip()) if p.strip()]
    return parts[-1] if parts else ""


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


_BACKCHANNELS = {
    "hmm",
    "hm",
    "uh huh",
    "uh-huh",
    "mm",
    "ok",
    "okay",
    "yes",
    "yeah",
    "right",
    "sure",
    "haan",
    "ha",
    "ji",
    "achha",
    "accha",
    "theek hai",
    "thik hai",
    "haan ji",
    "sahi",
    "हूँ",
    "हाँ",
    "हाँ जी",
    "हा",
    "जी",
    "अच्छा",
    "ठीक है",
    "सही",
    "ओके",
}


def is_backchannel(text: str) -> bool:
    """Short acknowledgement words that should not interrupt an agent mid-sentence."""
    cleaned = text.strip().lower().rstrip(".!?।,")
    if not cleaned:
        return True
    return cleaned in _BACKCHANNELS


#: Single words that only show the caller is listening (English, Hinglish, Hindi). Never "no",
#: "nahi", "wait", "ruko", "hello" or a number: those must stop the advisor.
_LISTENING_WORDS = {
    "hmm", "hm", "hmmm", "mm", "mhm", "uh", "huh", "ok", "okay", "okey", "yes", "yeah",
    "yep", "ya", "yah", "right", "sure", "haan", "han", "haa", "ha", "ji", "jee", "achha",
    "accha", "acha", "acchha", "theek", "thik", "hai", "sahi", "हाँ", "हां", "हा", "जी",
    "अच्छा", "ठीक", "है", "हम्म", "हूँ", "हूं", "ओके", "सही",
}  # fmt: skip

_SPLIT = re.compile(r"[\s,.!?।;:…\-]+")


def only_backchannel(text: str) -> bool:
    """True for a few listening words and nothing else ("Yes. Yes.", "haan ji", "Okay okay").

    These must not stop the advisor mid-sentence (11 Dec call: every "yes yes" cut it off).
    """
    words = [w for w in _SPLIT.split(text.strip().lower()) if w]
    return 0 < len(words) <= 6 and all(w in _LISTENING_WORDS for w in words)


def vad_thresholds(
    sensitivity: str = "normal", noise_profile: str = "phone"
) -> dict[str, int | float]:
    """Returns tunable VAD parameters (min_speech_ms, silence_hangover_ms, energy_threshold)."""
    sens_map = {"low": (320, 700, 0.65), "normal": (220, 520, 0.5), "high": (140, 380, 0.35)}
    min_ms, hang_ms, thresh = sens_map.get(sensitivity, sens_map["normal"])
    if noise_profile == "noisy":
        min_ms += 80
        thresh = min(0.85, thresh + 0.15)
    elif noise_profile == "quiet":
        hang_ms = max(320, hang_ms - 80)
        thresh = max(0.25, thresh - 0.1)
    return {
        "min_speech_ms": min_ms,
        "silence_hangover_ms": hang_ms,
        "energy_threshold": round(thresh, 2),
    }


_HELLO_WORDS = {"hello", "hallo", "helo", "hullo", "hell", "हेलो", "हैलो", "हलो", "हेल्लो", "ಹಲೋ"}
_POLITE = {"sir", "madam", "mam", "maam", "ji", "जी", "please", "yes", "haan", "ha", "हाँ", "हां"}
_CHECKS = {
    "are you there", "you there", "can you hear me", "can you hear", "do you hear me",
    "are you hearing", "are you hearing me", "you hearing", "hearing me", "audible",
    "am i audible", "is anyone there", "anybody there", "voice is not coming",
    "sun rahe ho", "sun rahe hain", "sunai de raha hai", "awaaz aa rahi hai",
    "आवाज़ आ रही है", "आवाज आ रही है", "सुन रहे हो", "सुन रहे हैं",
}  # fmt: skip


def is_are_you_there(text: str) -> bool:
    """A turn that only checks the line: "Hello? Hello?", "Are you hearing?", "Can you hear me,
    sir?" (11 Dec call f3b2d77f: each such turn cut off the advisor's late reply and started a
    new one, so the caller heard nothing at all)."""
    words = [w for w in re.split(r"[^\w\u0900-\u0DFF']+", text.lower()) if w]
    rest = [w for w in words if w not in _HELLO_WORDS and w not in _POLITE]
    if not words or len(words) > 8:
        return False
    if not rest:
        return any(w in _HELLO_WORDS for w in words)
    return " ".join(rest) in _CHECKS
