"""When the caller talks while the advisor is speaking (11 Dec call).

Two things went wrong on real calls:

1. "Yes, yes" or "haan ji" said while listening stopped the advisor in mid-sentence. Indian
   callers say these all the time to show they are listening. Now words that are only such
   listening sounds never stop the advisor; they are dropped and it carries on.
2. A real interruption cut the advisor off, but its memory still held the whole reply, so it
   moved on as if the caller had heard the rest ("When are you free?" was never heard).
   `unheard_part` works out what the caller missed; the gateway tells the model (cutOffNote).

Only speech mechanics live here; what the model is told is decided by the API gateway.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any

from .silence import only_backchannel

log = logging.getLogger("eigen_voice")

_WORD_EDGE = re.compile(r"^[^\w]+|[^\w]+$")


def _norm(word: str) -> str:
    return _WORD_EDGE.sub("", word.lower())


def unheard_part(said: str, heard: str) -> str:
    """The end of `said` the caller never heard, given `heard` (what played before the cut).

    LiveKit's heard text follows the audio and may stop inside a word ("When are y"); that
    word counts as not heard.

    The heard text is what went to the speech engine, which is not always what was said: a
    company's pronunciation fixes ("Whitefield" spoken as "Vhite field") and dropped markdown
    change words. Such a reply used to count as "nothing missed", so a cut-off question was
    silently lost (owner, 11 Dec: "it stops and it skips the whole line"). When the words stop
    lining up, the cut is placed by the number of words heard and moved back to the start of
    that sentence: the whole sentence the caller was in the middle of counts as not heard.
    """
    said_words = said.split()
    heard_words = heard.split()
    k = 0
    while k < len(heard_words) and k < len(said_words):
        h, s = _norm(heard_words[k]), _norm(said_words[k])
        if h == s:
            k += 1
            continue
        if k == len(heard_words) - 1 and s.startswith(h):
            break  # cut inside this word: it was not heard
        return _from_sentence_start(said_words, min(len(heard_words), len(said_words) - 1))
    return " ".join(said_words[k:]).strip()


_SENTENCE_END = re.compile(r"[.!?।]['\")\]]*$")


def _from_sentence_start(words: list[str], at: int) -> str:
    """The words from the start of the sentence that word `at` belongs to."""
    start = at
    while start > 0 and not _SENTENCE_END.search(words[start - 1]):
        start -= 1
    return " ".join(words[start:]).strip()


def current_speech_handle() -> Any | None:
    """The LiveKit speech handle the running reply belongs to (None if unknown)."""
    try:
        from livekit.agents.voice.agent_activity import _SpeechHandleContextVar
    except Exception:  # noqa: BLE001 - an upgrade moved it: no cut-off notes, the call goes on
        return None
    return _SpeechHandleContextVar.get(None)


def install_backchannel_guard(session: Any, on_dropped: Any = None) -> bool:
    """Listening sounds ("yes yes", "haan ji", "hmm") while the advisor speaks never stop it.

    LiveKit pauses the advisor when the caller makes sound for long enough, and commits a
    turn when they stop. Both steps are wrapped: a pause is skipped while the words so far are
    only listening sounds, and such a turn is dropped (its words cleared, so they do not join
    the caller's next sentence) and the paused advisor resumes at once. Returns False when
    LiveKit's internals are not as expected (the call goes on with LiveKit's own behaviour).
    """
    activity = getattr(session, "_activity", None)
    recognition = getattr(activity, "_audio_recognition", None)
    pause = getattr(activity, "_interrupt_by_audio_activity", None)
    end_of_turn = getattr(activity, "on_end_of_turn", None)
    if activity is None or recognition is None or pause is None or end_of_turn is None:
        log.warning("backchannel guard not installed (LiveKit internals changed)")
        return False

    def advisor_talking() -> bool:
        speech = getattr(activity, "_current_speech", None)
        return (
            speech is not None
            and not speech.done()
            and not speech.interrupted
            and speech.allow_interruptions
        )

    def guarded_pause() -> None:
        words = getattr(recognition, "_current_transcript", "") or ""
        if advisor_talking() and words.strip() and only_backchannel(words):
            return
        pause()

    def guarded_end_of_turn(info: Any) -> bool:
        words = getattr(info, "new_transcript", "") or ""
        if advisor_talking() and only_backchannel(words):
            log.info("listening sound while the advisor speaks: carrying on")
            loop = asyncio.get_event_loop()
            # After LiveKit finishes this turn decision: clear the words, resume at once.
            loop.call_soon(_clear_and_resume, session, activity)
            if on_dropped is not None:
                on_dropped(words)
            return False
        return bool(end_of_turn(info))

    activity._interrupt_by_audio_activity = guarded_pause
    activity.on_end_of_turn = guarded_end_of_turn
    return True


def _clear_and_resume(session: Any, activity: Any) -> None:
    try:
        session.clear_user_turn()
    except Exception as e:  # noqa: BLE001
        log.debug("clear_user_turn failed: %s", e)
    if getattr(activity, "_paused_speech", None) is not None:
        start = getattr(activity, "_start_false_interruption_timer", None)
        if start is not None:
            start(0.0)  # LiveKit's own resume, without waiting
