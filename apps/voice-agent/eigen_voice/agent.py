"""The LiveKit side of a call: hearing, speaking, timers, keypad, recording and hang-up.

The turn engine (`CallBrain`) decides nothing by itself either: it asks the voice gateway. This
module only connects it to LiveKit's AgentSession (speech-to-text, voice activity detection,
the multilingual turn detector, barge-in and text-to-speech).
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import time
from collections.abc import AsyncGenerator, AsyncIterable, AsyncIterator, Callable
from pathlib import Path
from typing import Any

from livekit import rtc
from livekit.agents import Agent, AgentSession, FlushSentinel, ModelSettings, llm, room_io, stt

from .apology import apology_frames
from .audio_meter import AudioMeter
from .brain import CallBrain, Say
from .gateway import Gateway
from .hearing import compare
from .koyal import SpeechRouter
from .overlap import current_speech_handle, unheard_part
from .phrase_cache import AudioCache
from .played import record_played
from .recorder import CallRecorder
from .redaction import looks_like_sensitive_number, redact_live
from .rescue import Heard, SpeechRescue
from .silence import (
    CallClock,
    LengthAction,
    NotHeardTracker,
    SilenceAction,
    SilenceTracker,
    StuckAction,
    StuckWatch,
    is_are_you_there,
    last_sentence,
)
from .speech import (
    STT_MODEL,
    Pronouncer,
    Pronunciation,
    for_speech,
    from_stt_language,
    locale_for_text,
    stt_language,
    tts_options,
)
from .transfer import Transferer

log = logging.getLogger("eigen_voice.agent")


#: Speak what is waiting when the next sentence is slower than this (a lookup mid-reply).
#: While a transfer rings: "it's ringing, just a moment" after this long, in a quiet moment.
RINGING_NOTE_S = 10.0
RINGING_QUIET_S = 2.0
FLUSH_IF_WAITING_S = 0.4
#: How long a fixed line waits to see that nothing follows it in the same speech, before its
#: kept audio is used (a `say` ends at once; a model reply goes on).
SINGLE_LINE_WAIT_S = 0.15
#: After a goodbye the advisor said on its own, this many quiet seconds end the call (a person
#: waits a moment for "one more thing"; anything said keeps the call going).
CLOSE_AFTER_GOODBYE_S = 4.0
# How long a turn waits for its language check (started when the caller stopped, it is usually
# back before the live words), and how sure it must be to change anything.
LANGUAGE_WAIT_S = 0.5
LANGUAGE_SURE = 0.9


def _stt_group(locale: str) -> str:
    """The live stream's setting a language needs: English and Hindi are both heard in en-IN."""
    return "en" if locale in ("en", "hi") else locale


async def flow_to_speech(
    says: AsyncIterator[Say],
    before_each: Callable[[], None] = lambda: None,
    wait_s: float = FLUSH_IF_WAITING_S,
) -> AsyncGenerator[str | FlushSentinel, None]:
    """Text for the speech engine, flushed only when needed.

    A flush per sentence opens a new Sarvam session every time: a gap, and the intonation
    starts again, which sounds robotic. So the first line is flushed at once (the caller hears
    it quickly), the rest flows as one stream, and anything not yet spoken is flushed when the
    next sentence takes longer than `wait_s` (for example while a tool runs).
    """
    it = aiter(says)
    flushed_first = False
    pending = False
    nxt: asyncio.Task[Say] | None = None
    try:
        while True:
            nxt = asyncio.ensure_future(anext(it))
            if pending:
                done, _ = await asyncio.wait({nxt}, timeout=wait_s)
                if not done:
                    pending = False
                    yield FlushSentinel()
            try:
                say = await nxt
            except StopAsyncIteration:
                return
            nxt = None
            before_each()
            yield say.text + " "
            if not flushed_first:
                flushed_first = True
                yield FlushSentinel()
            else:
                pending = True
    finally:
        if nxt is not None and not nxt.done():
            nxt.cancel()
            with contextlib.suppress(BaseException):
                await nxt
        closer = getattr(it, "aclose", None)
        if closer is not None:
            with contextlib.suppress(Exception):
                await closer()


#: Listening words dropped this close to the end of a question answer it.
DROPPED_ANSWER_S = 1.5


def end_of_turn_ms(metrics: dict[str, Any]) -> int | None:
    """Caller's last word to the turn being accepted. LiveKit 1.9 renamed
    `end_of_utterance_delay` to `end_of_turn_delay` (the column was empty from then on)."""
    for key in ("end_of_turn_delay", "end_of_utterance_delay"):
        value = metrics.get(key)
        if isinstance(value, (int, float)):
            return int(value * 1000)
    return None


class CallRuntime:
    """Everything one call needs at runtime, shared by the agent and the session hooks."""

    def __init__(
        self,
        brain: CallBrain,
        gateway: Gateway,
        *,
        text_mode: bool,
        transferer: Transferer | None,
        hang_up: Any,
        recorder: CallRecorder | None,
        screen_hold_s: float = 60.0,
        rescue: SpeechRescue | None = None,
        hearing_check: bool = False,
    ) -> None:
        self.brain = brain
        self.gateway = gateway
        self.text_mode = text_mode
        self.opened = False
        self.room: rtc.Room | None = None
        self.started = time.monotonic()
        self._first_voice_logged = False
        # Outgoing phone calls: greet after the person's "hello" (see AdvisorAgent.on_enter).
        self.wait_for_hello = False
        self.hello = asyncio.Event()
        self.greeted_at: float | None = None  # wall clock, like the turn metrics
        self.transferer = transferer
        self._hang_up = hang_up
        self.recorder = recorder
        start = brain.start
        self.pronouncer = Pronouncer(
            [Pronunciation(p["term"], p["say"]) for p in start.pronunciations if "term" in p]
        )
        self.silence = SilenceTracker(
            start.limits.silencePromptSeconds,
            start.limits.silenceMaxPrompts,
            hold_s=screen_hold_s,
        )
        self.not_heard = NotHeardTracker()
        #: A transfer is ringing the team member: no "are you still there?" meanwhile (owner,
        #: 25 Dec: asked twice while Radhe's phone rang).
        self.transfer_ringing = False
        # The advisor stuck "thinking", or a noisy line holding the caller's turn open.
        self.stuck = StuckWatch()
        # A second listen for short answers the live speech-to-text drops (rescue.py).
        self.rescue = rescue
        self._rescue_task: asyncio.Task[str] | None = None
        # Each turn's language, checked by the second listen (check_language).
        self._turn_start: float | None = None
        self._lang_task: asyncio.Task[Heard | None] | None = None
        # Each turn heard again in the live language, to measure mishearing (hearing.py).
        self.hearing_check = hearing_check
        self._hear_task: asyncio.Task[str] | None = None
        self.live_stt_language = rescue.language if rescue is not None else ""
        self.clock = CallClock(time.monotonic(), start.limits.maxCallMinutes)
        self.session: AgentSession | None = None
        self.voice_locale: str | None = None
        # Audio of fixed lines with no customer details, replayed instead of generated again.
        self.audio_cache: AudioCache | None = AudioCache(
            Path(os.environ.get("VOICE_AUDIO_CACHE_DIR") or "/tmp/eigen-audio-cache")
        )
        self._cacheable: set[str] | None = None
        self.tts_characters = 0
        self.stt_seconds = 0.0
        self._user_speaking_since: float | None = None
        self.last_stt_language: str | None = None
        # The final words of the caller's turn so far, for the head start (CallBrain.head_start).
        self._finals: list[str] = []
        self.transferred = False
        self.closing = False
        # The caller hung up (or their line dropped): nothing more is said or prompted (owner,
        # 11 Dec: "Hello? Are you still there?" was said two seconds after Raj hung up).
        self.caller_left = False
        self._tasks: set[asyncio.Task[Any]] = set()
        # What each reply said, by LiveKit speech handle id, to tell what a cut-off missed.
        self._said: dict[str, list[str]] = {}
        self._last_said = ""
        # Listening words ("yes yes") dropped while the advisor spoke: (words, when).
        self._dropped: tuple[str, float] | None = None

    # -------------------------------------------------------------- helpers

    def spawn(self, coro: Any) -> None:
        task = asyncio.ensure_future(coro)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def sync_voice(self, text: str = "") -> None:
        """Speak with the voice of the language `text` is written in (else the call's language)."""
        session = self.session
        locale = locale_for_text(text, self.brain.locale) if text else self.brain.locale
        if session is None or locale == self.voice_locale:
            return
        self.voice_locale = locale
        tts = session.tts
        update = getattr(tts, "update_options", None)
        if update is None or self.brain.start.speech.provider != "sarvam":
            return
        with contextlib.suppress(Exception):
            # Model and voice change together: a v4 voice only speaks its own language.
            speech = self.brain.start.speech
            update(
                **tts_options(
                    locale, speech.voices, speech.speed, koyal=isinstance(tts, SpeechRouter)
                )
            )

    def audio_cache_key(self, text: str) -> str | None:
        """The audio cache key of a whole line, or None when it may not be kept: only lines the
        gateway listed as free of customer details (the company's fixed phrases and openings
        without a name or requirement), and only with real speech."""
        start = self.brain.start
        if self.audio_cache is None or self.session is None or start.speech.provider != "sarvam":
            return None
        if self._cacheable is None:
            self._cacheable = {t.strip() for t in start.cacheable if t.strip()}
            for by_key in start.phrases.values():
                self._cacheable.update(t.strip() for t in by_key.values() if t and "{{" not in t)
        line = text.strip()
        if line not in self._cacheable or len(line) > AudioCache.MAX_CHARS:
            return None
        tts = self.session.tts
        locale = self.voice_locale or self.brain.locale
        settings = tts_options(
            locale, start.speech.voices, start.speech.speed, koyal=isinstance(tts, SpeechRouter)
        )
        return AudioCache.key([settings, type(tts).__name__], for_speech(line, self.pronouncer))

    def interrupt(self) -> None:
        """Stops the agent's current speech, except the AI disclosure (it is never cut off)."""
        if self.session is not None:
            with contextlib.suppress(RuntimeError):
                self.session.interrupt()

    async def speak(self, says: AsyncIterator[Say] | list[Say], interruptible: bool = True) -> None:
        if self.session is None or self.closing or self.caller_left:
            return
        items = [s async for s in says] if not isinstance(says, list) else says
        text = " ".join(s.text for s in items if s.text).strip()
        if text:
            # The caller may hang up while a line is being prepared: nothing to say then.
            with contextlib.suppress(RuntimeError):
                self.session.say(text, allow_interruptions=interruptible)

    # -------------------------------------------------------------- after speech

    # -------------------------------------------------------------- talking over the advisor

    def track_reply(self, handle: Any, said: list[str]) -> None:
        """`said` fills with the text of the reply `handle` speaks (see llm_node)."""
        self._said[handle.id] = said

    def reply_done(self, handle: Any) -> None:
        """A reply finished or was cut off. If cut off, remember what the caller missed: it
        goes with their next words to the gateway, which tells the model (11 Dec call)."""
        said = "".join(self._said.pop(handle.id, []))
        if said:
            self._last_said = said
        if not handle.interrupted:
            return
        heard = " ".join(
            (getattr(item, "text_content", None) or "")
            for item in handle.chat_items
            if getattr(item, "role", None) == "assistant"
        ).strip()
        if not heard and not said:
            return  # nothing was said: nothing to report
        unheard = unheard_part(said, heard) if said else ""
        if unheard:
            self.brain.unheard = unheard
            log.info("cut off: %d of %d characters not heard", len(unheard), len(said))
        line = "The caller interrupted; the agent stopped speaking."
        if unheard:
            line += f' Not heard: "{unheard[:300]}"'
        self.spawn(self.gateway.agent_line(line, locale=self.brain.locale, speaker="SYSTEM"))

    def backchannel_dropped(self, words: str) -> None:
        self._dropped = (words, time.monotonic())

    def answer_with_dropped_words(self) -> None:
        """A "yes yes" said over the last words of a question was the answer to it: once the
        advisor finishes, it is taken as the caller's turn instead of being lost."""
        dropped, self._dropped = self._dropped, None
        if dropped is None or self.session is None or self.closing:
            return
        words, at = dropped
        if time.monotonic() - at > DROPPED_ANSWER_S or not self._last_said.rstrip().endswith("?"):
            return
        log.info("listening words at the end of a question: taken as the answer")
        with contextlib.suppress(Exception):
            self.session.generate_reply(user_input=words)

    async def on_agent_listening(self) -> None:
        pending = self.brain.take_pending()
        if pending is None:
            return
        if pending.kind == "transfer" and pending.plan and self.transferer:
            self.transfer_ringing = True
            note = asyncio.ensure_future(self._ringing_note())
            try:
                answered = await self.transferer.run(pending.plan)
            finally:
                note.cancel()
                self.transfer_ringing = False
                self.silence.caller_spoke()  # the quiet wait does not count as silence
            if answered:
                self.transferred = True
                async for _ in self.brain.transfer_finished(
                    True, pending.reason or "CUSTOMER_ASKED"
                ):
                    pass
                await self.close(status="TRANSFERRED", reason=None, leave_only=True)
                return
            await self.speak(
                self.brain.transfer_finished(
                    False,
                    pending.reason or "CUSTOMER_ASKED",
                    getattr(self.transferer, "last_failure", "NO_ANSWER"),
                )
            )
            return
        if pending.kind == "transfer":
            await self.speak(
                self.brain.transfer_finished(False, pending.reason or "CUSTOMER_ASKED")
            )
            return
        await self.close(status=pending.status, reason=pending.reason)

    async def _ringing_note(self) -> None:
        """v26+: "It's ringing, just a moment please." once, in a quiet moment after about 10
        seconds of ringing, so the caller is never left in silence (owner, 25 Dec)."""
        with contextlib.suppress(asyncio.CancelledError):
            await asyncio.sleep(RINGING_NOTE_S)
            while self.transfer_ringing and not self.closing:
                if self.silence.quiet_for(time.monotonic()) >= RINGING_QUIET_S:
                    say = await self.brain.ringing_line()
                    if say:
                        await self.speak([say])
                    return
                await asyncio.sleep(0.5)

    async def close(
        self, *, status: Any = "COMPLETED", reason: str | None = None, leave_only: bool = False
    ) -> None:
        """Ends the call once: recording upload, end report, hang up."""
        if self.closing:
            return
        self.closing = True
        await self.upload_recording()
        if not leave_only:
            with contextlib.suppress(Exception):
                await self.brain.gateway.event("ADVISOR_ENDED")
            with contextlib.suppress(Exception):
                await self.brain.finish(
                    status,
                    reason,
                    stt_seconds=self.stt_seconds,
                    tts_characters=self.tts_characters,
                )
        await self._hang_up(leave_only)

    async def upload_recording(self) -> None:
        rec = self.recorder
        if rec is None or rec.stopped:
            return
        rec.stopped = True
        if not self.brain.recording_allowed or not rec.has_audio():
            return
        try:
            await self.gateway.recording(rec.wav())
        except Exception:
            log.warning("recording upload failed for this call")

    def record_played_speech(self) -> None:
        """The advisor's side of the recording: what the caller heard (played.py)."""
        rec = self.recorder
        if rec is None or self.session is None:
            return

        def played(pcm: bytes, started_at: float) -> None:
            if not rec.stopped and self.brain.recording_allowed:
                rec.add("agent", pcm, started_at)

        record_played(self.session, played)

    def stop_recording_if_objected(self) -> None:
        if self.recorder and not self.brain.recording_allowed and not self.recorder.stopped:
            self.recorder.stop_and_discard()

    # -------------------------------------------------------------- timers

    def mark_caller_left(self) -> None:
        if not self.caller_left:
            self.caller_left = True
            log.info("the caller left the call")

    async def watch_timers(self) -> None:
        while not self.closing:
            await asyncio.sleep(0.25)
            if self.caller_left:
                return
            now = time.monotonic()
            length = self.clock.poll(now)
            if length is LengthAction.WARN:
                await self.speak([await self.brain.length_warning()])
            elif length is LengthAction.END:
                self.interrupt()
                await self.speak([await self.brain.length_end()], interruptible=False)
                continue
            if self.text_mode:
                continue  # typing takes longer than speaking: no silence prompts
            if self.transfer_ringing:
                continue  # the caller is waiting for the team member, as they were asked
            if self.brain.closing_wait:
                # After the advisor's goodbye: no "are you still there?". A few quiet seconds
                # end the call; if the caller speaks, the conversation simply goes on.
                if self.silence.quiet_for(now) >= CLOSE_AFTER_GOODBYE_S:
                    await self.brain.close_after_goodbye()
                    await self.on_agent_listening()
                continue
            streak = self.not_heard.poll(now, self.can_answer_not_heard())
            if streak:
                words = await self.take_rescue()
                if words and self.can_answer_not_heard():
                    # The live stream dropped them; the second listen heard them: a normal turn.
                    log.info("second listen heard %d characters the live stream missed", len(words))
                    self.not_heard.words_heard()
                    self.silence.caller_spoke()
                    await self.reply_to_words(words)
                    continue
                log.info("caller spoke but no words came through (%d)", streak)
                repeat = last_sentence(self._last_said) if streak == 1 else ""
                await self.speak([await self.brain.not_heard(streak, repeat)])
                continue
            if await self.unstick(now):
                continue
            action = self.silence.poll(now)
            if action is SilenceAction.PROMPT:
                await self.speak([await self.brain.silence_prompt()])
            elif action is SilenceAction.END:
                await self.speak([await self.brain.silence_end()], interruptible=False)
            elif action is SilenceAction.HOLD_END:
                await self.brain.hold_expired()
                await self.on_agent_listening()

    async def unstick(self, now: float) -> bool:
        """Never silent for the rest of the call (owner, 11 Dec). True if it acted."""
        session = self.session
        action = self.stuck.poll(now)
        if action is StuckAction.NONE or session is None or self.transferred:
            return False
        if self.silence.holding or self.brain.holding_for_person:
            return False  # waiting for a person on purpose (call screener, transfer)
        if action is StuckAction.THINKING:
            log.warning("advisor stuck thinking for %.0f s: asking again", self.stuck.thinking_s)
            self.interrupt()
            await self.speak([await self.brain.not_heard(2)])
            return True
        # The caller's turn never ends: answer the words heard, or ask them to say it again.
        if action is StuckAction.CALLER_HELD:
            log.warning("caller turn held open by line noise: answering the words heard")
            with contextlib.suppress(Exception):
                session.commit_user_turn(transcript_timeout=1.0)
            return True
        log.warning("caller turn held open with no words: asking them to repeat")
        with contextlib.suppress(Exception):
            session.clear_user_turn()
        await self.speak([await self.brain.not_heard(2)])
        return True

    def start_rescue(self, span: tuple[float, float]) -> None:
        self.cancel_rescue()
        if self.rescue is not None:
            self._rescue_task = asyncio.ensure_future(self.rescue.words(*span))

    def cancel_rescue(self) -> None:
        task, self._rescue_task = self._rescue_task, None
        if task is not None and not task.done():
            task.cancel()

    async def take_rescue(self) -> str:
        """The second listen's words for the last wordless turn, or "" (waits at most 2.5 s)."""
        task, self._rescue_task = self._rescue_task, None
        if task is None:
            return ""
        try:
            return await asyncio.wait_for(task, 2.5)
        except (TimeoutError, asyncio.CancelledError):
            return ""

    def answers_line_check(self, text: str) -> bool:
        """A bare "hello? can you hear me?" right after a reply they talked over: answered at
        once with "Yes, I'm here" and the missed question, which cannot be cut off. Sending it
        to the model took about 2 s, by which time the next "hello?" cut that reply off too
        (11 Dec call f3b2d77f: six replies in a row cut after their first word, silence)."""
        unheard = self.brain.unheard
        if self.text_mode or not unheard or not is_are_you_there(text):
            return False
        self.brain.unheard = None
        log.info("line check after a cut-off reply: answering at once")
        # The whole question again, not its missing end (18 Dec: "Yes, I'm here. looking at?").
        missed = last_sentence(unheard)
        whole = last_sentence(self._last_said)
        repeat = whole if missed and whole.endswith(missed) else missed
        self.spawn(self._answer_line_check(repeat))
        return True

    async def _answer_line_check(self, repeat: str) -> None:
        say = await self.brain.line_check(repeat)
        if say.text:
            await self.speak([say], interruptible=False)

    def start_head(self) -> None:
        """The caller paused with final words: start the reply to them (used only if the turn
        ends with exactly these words)."""
        if self._finals and not self.closing:
            self.brain.head_start(" ".join(self._finals), self.last_stt_language)

    def take_finals(self) -> None:
        """The turn was taken: its words are not the next turn's."""
        self._finals = []

    def start_language_check(self, now: float) -> None:
        if self.rescue is None or self._turn_start is None:
            return
        if self._lang_task is not None and not self._lang_task.done():
            self._lang_task.cancel()
        self._lang_task = asyncio.ensure_future(self.rescue.identify(self._turn_start, now))
        if self.hearing_check:
            if self._hear_task is not None and not self._hear_task.done():
                self._hear_task.cancel()
            self._hear_task = asyncio.ensure_future(self.rescue.turn_words(self._turn_start, now))
            self.stt_seconds += now - self._turn_start  # its cost counts with the call's

    def take_hearing(self) -> asyncio.Task[str] | None:
        """The second listen of the turn about to be answered (None if not started)."""
        task, self._hear_task = self._hear_task, None
        return task

    async def measure_hearing(
        self, live: str, second: asyncio.Task[str], seq: asyncio.Future[int]
    ) -> None:
        """Compares the live words with the second listen and sends only the counts (ADR
        0086). Runs beside the reply and never delays it; any failure just skips the line."""
        try:
            heard = await asyncio.wait_for(second, 8.0)
            line = await asyncio.wait_for(seq, 15.0)
        except (TimeoutError, asyncio.CancelledError):
            return
        clean, _ = redact_live(heard)  # masked the same way as the live words
        result = compare(live, clean)
        if result is None:
            return
        log.info("hearing: %d of %d words differ", result.edits, result.words)
        with contextlib.suppress(Exception):
            await self.gateway.hearing(line, result.words, result.edits)

    async def check_language(self, text: str, locale: str | None) -> tuple[str, str | None]:
        """The turn's words and language. The live stream listens in one language; a caller who
        speaks another comes out as nonsense in Roman letters (11 Dec call 136d04d5: Kannada as
        "Haa kodteeni. Alla", so the call never switched and the advisor misread a place). When
        the second listen is sure (90% or more) the turn is in a language the live stream is not
        set for, and heard at least two words, its words (in their own script) and language go
        to the gateway instead, which switches the call by its usual rules."""
        task, self._lang_task = self._lang_task, None
        self._turn_start = None
        if task is None:
            return text, locale
        waited = time.monotonic()
        try:
            heard = await asyncio.wait_for(task, LANGUAGE_WAIT_S)
        except (TimeoutError, asyncio.CancelledError):
            heard = None
        # Numbers only: how long this turn waited for its language check (speed, 12 Dec).
        log.info("language check waited %d ms", int((time.monotonic() - waited) * 1000))
        if heard is None:
            return text, locale
        if heard is None or heard.probability < LANGUAGE_SURE:
            return text, locale
        live = from_stt_language(self.live_stt_language) or "en"
        if _stt_group(heard.locale) == _stt_group(live) or len(heard.text.split()) < 2:
            return text, locale
        log.info(
            "caller speaks %s (%.2f): using the second listen's words",
            heard.locale,
            heard.probability,
        )
        return heard.text, heard.locale

    def sync_stt_language(self) -> None:
        """Points the live speech-to-text (and the second listen) at the call's language, after
        the gateway switched it; English and Hindi share en-IN (stt_language)."""
        target = stt_language(self.brain.locale)
        if self.rescue is None or target == self.live_stt_language:
            return
        stt_engine = getattr(self.session, "stt", None)
        try:
            opts = getattr(stt_engine, "_opts", None)
            if opts is not None:
                opts.language = target
            for stream in list(getattr(stt_engine, "_streams", None) or []):
                stream.update_options(language=target, model=STT_MODEL, mode="codemix")
        except Exception as e:
            log.warning("could not switch the live speech-to-text: %s", type(e).__name__)
            return
        log.info("live speech-to-text now listens in %s", target)
        self.live_stt_language = target
        self.rescue.language = target

    async def reply_to_words(self, words: str) -> None:
        session = self.session
        if session is None:
            return
        clean, _ = redact_live(words)  # sensitive numbers never reach the model
        await reply_text(session, clean)

    def can_answer_not_heard(self) -> bool:
        """Only while the advisor waits for the caller after its opening, in a normal call."""
        session = self.session
        brain = self.brain
        return (
            session is not None
            and self.greeted_at is not None
            and not self.closing
            and not self.transferred
            and not self.silence.holding
            and not brain.holding_for_person
            and not brain.closing_wait
            and brain.pending is None
            and getattr(session, "agent_state", None) == "listening"
            and getattr(session, "user_state", None) != "speaking"
        )

    # -------------------------------------------------------------- session events

    def attach(
        self, session: AgentSession, room: rtc.Room | None, caller_identity: str | None = None
    ) -> None:
        self.session = session
        self.room = room
        if room is not None and caller_identity:

            @room.on("participant_disconnected")
            def _left(p: rtc.RemoteParticipant) -> None:
                # Only the caller: a team member leaving a warm transfer is not the end.
                if p.identity == caller_identity:
                    self.mark_caller_left()

        @session.on("agent_state_changed")
        def _agent_state(ev: Any) -> None:
            self.stuck.agent(ev.new_state, time.monotonic())
            if ev.new_state == "speaking" and not self._first_voice_logged:
                self._first_voice_logged = True
                log.info(
                    "first agent audio out %d ms after the call was answered",
                    (time.monotonic() - self.started) * 1000,
                )
            if ev.new_state == "listening":
                self.silence.agent_listening(time.monotonic())
                if ev.old_state == "speaking":
                    self.answer_with_dropped_words()
                    self.spawn(self.on_agent_listening())
            else:
                self.silence.busy()

        @session.on("user_state_changed")
        def _user_state(ev: Any) -> None:
            log.info("caller state: %s -> %s", ev.old_state, ev.new_state)
            now = time.monotonic()
            self.stuck.caller(ev.new_state, now)
            if ev.new_state == "speaking":
                # Talking again: a reply started in the pause would answer half a turn.
                self.brain.cancel_head_start()
                self.hello.set()
                self.silence.caller_spoke()
                self.not_heard.speech_started(now)
                self.cancel_rescue()
                if self._turn_start is None:
                    self._turn_start = now
                self._user_speaking_since = now
            elif self._user_speaking_since is not None:
                if now - self._user_speaking_since >= 0.4:
                    self.start_language_check(now)
                self.start_head()
                self.stt_seconds += now - self._user_speaking_since
                self._user_speaking_since = None
                # Only sounds made while the advisor waits count: over its own speech they may
                # be the line's echo or a cough (and listening words are handled elsewhere).
                self.not_heard.speech_ended(
                    now, counts=getattr(session, "agent_state", None) == "listening"
                )
                span = self.not_heard.last_span
                if self.rescue is not None and span is not None and span[1] == now:
                    self.start_rescue(span)

        @session.on("user_input_transcribed")
        def _transcribed(ev: Any) -> None:
            # Length only: the words themselves never go to the log.
            log.info(
                "heard: %s, %d characters",
                "final" if ev.is_final else "partial",
                len(ev.transcript or ""),
            )
            # Words heard mean the caller is talking, even when the voice detector missed it
            # (quiet phone audio): never ask "are you still there?" while they are answering.
            if (ev.transcript or "").strip():
                self.stuck.words(time.monotonic())
                self.silence.caller_spoke()
                self.not_heard.words_heard()
                self.cancel_rescue()
            # The caller is still talking and has started saying an Aadhaar or card number.
            if ev.is_final:
                self.last_stt_language = from_stt_language(getattr(ev, "language", None))
                if (ev.transcript or "").strip():
                    self._finals.append(ev.transcript.strip())
                    if self._user_speaking_since is None:
                        self.start_head()
            elif looks_like_sensitive_number(ev.transcript):
                self.spawn(self.sensitive_interrupt())

        @session.on("speech_created")
        def _speech(ev: Any) -> None:
            handle = getattr(ev, "speech_handle", None)
            if handle is not None:
                handle.add_done_callback(self.reply_done)

        @session.on("error")
        def _error(ev: Any) -> None:
            err = ev.error
            log.warning(
                "session error (%s, recoverable=%s): %s",
                getattr(err, "type", type(err).__name__),
                getattr(err, "recoverable", None),
                str(getattr(err, "error", err))[:300],
            )
            if getattr(err, "recoverable", True):
                return
            kind = str(getattr(err, "type", ""))
            if "tts" in kind:
                self.spawn(self.speech_failed("TTS_FAILED"))
            elif "stt" in kind:
                self.spawn(self.speech_failed("STT_FAILED"))

        if room is not None:

            @room.on("sip_dtmf_received")
            def _dtmf(ev: Any) -> None:
                if str(getattr(ev, "digit", "")) == "0":
                    self.spawn(self.keypad_zero())

    async def sensitive_interrupt(self) -> None:
        say = await self.brain.sensitive_interrupt()
        if say and self.session:
            self.interrupt()
            self.session.say(say.text, allow_interruptions=False, add_to_chat_ctx=False)

    async def keypad_zero(self) -> None:
        self.interrupt()
        await self.speak(self.brain.keypad_zero(), interruptible=False)

    async def speech_failed(self, kind: Any) -> None:
        """Speech broke: the recorded apology (no speech engine needed), a callback, hang up."""
        if self.closing or self.session is None:
            return
        await self.brain.event(kind)
        text = self.brain.start.phrase("apology", self.brain.locale)
        with contextlib.suppress(Exception):
            handle = self.session.say(
                text,
                audio=apology_frames(self.brain.locale),
                allow_interruptions=False,
                add_to_chat_ctx=False,
            )
            await asyncio.wait_for(handle.wait_for_playout(), timeout=15)
        await self.close(status="FAILED", reason=kind)


#: Longest wait for the caller's audio before the opening is said anyway.
AUDIO_READY_WAIT_S = 2.0
#: After the caller's audio arrives: no extra pause (owner, 10 Dec: speak at once).
AUDIO_SETTLE_S = 0.0


async def caller_audio_ready(
    room: rtc.Room | None,
    wait_s: float = AUDIO_READY_WAIT_S,
    settle_s: float = AUDIO_SETTLE_S,
) -> bool:
    """True once a caller's audio track is subscribed (then a short settle); False after
    `wait_s` without one. Text-mode and test rooms have no audio: they wait at most `wait_s`."""
    if room is None:
        return False
    deadline = time.monotonic() + wait_s
    while time.monotonic() < deadline:
        for p in room.remote_participants.values():
            for pub in p.track_publications.values():
                if pub.kind == rtc.TrackKind.KIND_AUDIO and pub.subscribed:
                    await asyncio.sleep(settle_s)
                    return True
        await asyncio.sleep(0.05)
    return False


#: Outgoing calls: longest wait for the person's "hello" before greeting anyway.
HELLO_WAIT_S = 5.0
#: After their "hello" starts: a moment so the greeting does not talk over it.
HELLO_GAP_S = 0.4
#: Words that ended within this long after the greeting started were said before it.
HELLO_ANSWERED_S = 1.0


class AdvisorAgent(Agent):
    """The advisor on a call. Its replies come only from the turn engine (see llm_node)."""

    def __init__(self, rt: CallRuntime) -> None:
        # The real instructions are the versioned voice prompt held by the API; the session's
        # own model is never used.
        super().__init__(instructions="Replies come from the Eigen voice gateway.")
        self.rt = rt

    async def on_enter(self) -> None:
        # The opening is said once per call: on 10 Dec it was heard twice, six seconds apart.
        if self.rt.opened:
            return
        self.rt.opened = True
        self.rt.record_played_speech()
        # Wait until the caller's audio is really flowing: right after "answered" the phone
        # line may not carry sound yet, and a greeting said then is lost (10 Dec: the caller
        # heard the first words about 8 seconds after answering).
        t0 = time.monotonic()
        if not self.rt.text_mode:
            heard = await caller_audio_ready(self.rt.room)
            log.info(
                "opening: caller audio %s after %d ms",
                "ready" if heard else "not ready",
                (time.monotonic() - t0) * 1000,
            )
        opening = await self.rt.brain.opening()
        if self.rt.wait_for_hello:
            # An outgoing call: Indian lines often carry no sound for the first seconds after
            # "answered" (10 Dec: the caller's "hello" arrived 5.2 s after it and only the end
            # of the greeting was heard). People say "hello" when they pick up, so greet once
            # it arrives, or after HELLO_WAIT_S if they stay quiet.
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self.rt.hello.wait(), HELLO_WAIT_S)
            log.info(
                "opening: %s after %d ms",
                "caller said hello" if self.rt.hello.is_set() else "no hello",
                (time.monotonic() - t0) * 1000,
            )
            await asyncio.sleep(HELLO_GAP_S if self.rt.hello.is_set() else 0)
        # Their "hello" is not a question to answer: the greeting is the reply.
        self.rt.greeted_at = time.time()
        with contextlib.suppress(Exception):
            self.session.clear_user_turn()
        log.info("opening: speaking after %d ms", (time.monotonic() - t0) * 1000)
        # The AI disclosure (and recording notice) always comes first and cannot be cut off.
        if self.rt.caller_left:
            return  # they hung up while we waited for their hello
        self.rt._last_said = opening.text  # what "Yes, I'm here" repeats if no words come
        self.session.say(opening.text, allow_interruptions=False)

    def stt_node(
        self, audio: AsyncIterable[rtc.AudioFrame], model_settings: ModelSettings
    ) -> AsyncIterable[stt.SpeechEvent | str]:
        return self._hear(audio, model_settings)

    async def _hear(
        self, audio: AsyncIterable[rtc.AudioFrame], model_settings: ModelSettings
    ) -> AsyncIterator[stt.SpeechEvent | str]:
        rec = self.rt.recorder
        rescue = self.rt.rescue

        meter = AudioMeter()

        async def tapped() -> AsyncIterator[rtc.AudioFrame]:
            resampler: rtc.AudioResampler | None = None
            async for frame in audio:
                # Levels only (no words): tells "the line is silent" from "we dropped it".
                line = meter.add(bytes(frame.data), frame.sample_rate, time.monotonic())
                if line:
                    log.info(line)
                recording = rec is not None and not rec.stopped and self.rt.brain.recording_allowed
                if recording or rescue is not None:
                    if frame.sample_rate != 16000 or frame.num_channels != 1:
                        resampler = resampler or rtc.AudioResampler(
                            frame.sample_rate, 16000, num_channels=frame.num_channels
                        )
                        chunks = [_mono(f) for f in resampler.push(frame)]
                    else:
                        chunks = [bytes(frame.data)]
                    for chunk in chunks:
                        if recording and rec is not None:
                            rec.add("caller", chunk, time.time())
                        if rescue is not None:
                            rescue.add(chunk, time.monotonic())
                yield frame

        events = Agent.default.stt_node(self, tapped(), model_settings)
        async for ev in events:
            if isinstance(ev, stt.SpeechEvent):
                # Sensitive numbers never reach the live transcript or the chat history.
                found_any = False
                for alt in ev.alternatives:
                    clean, found = redact_live(alt.text)
                    if found:
                        alt.text = clean
                        found_any = True
                if found_any and ev.type == stt.SpeechEventType.FINAL_TRANSCRIPT:
                    self.rt.spawn(self.rt.sensitive_interrupt())
            yield ev

    async def llm_node(
        self,
        chat_ctx: llm.ChatContext,
        tools: list[Any],
        model_settings: ModelSettings,
    ) -> AsyncIterator[str | FlushSentinel]:
        rt = self.rt
        last = next(
            (
                i
                for i in reversed(chat_ctx.items)
                if getattr(i, "type", "") == "message" and getattr(i, "role", "") == "user"
            ),
            None,
        )
        text = (getattr(last, "text_content", None) or "").strip() if last else ""
        rt.take_finals()
        if not text or rt.closing:
            rt.brain.cancel_head_start()
            return
        metrics: dict[str, Any] = dict(getattr(last, "metrics", {}) or {})
        # The "hello" said before the greeting was answered by the greeting itself.
        if rt.greeted_at is None or float(metrics.get("stopped_speaking_at") or 1e18) < (
            rt.greeted_at + HELLO_ANSWERED_S
        ):
            log.info("skipping the caller's words from before the greeting")
            return
        if rt.answers_line_check(text):
            return
        stt_ms = (
            int(metrics["transcription_delay"] * 1000) if "transcription_delay" in metrics else None
        )
        eou_ms = end_of_turn_ms(metrics)
        turn_dec_ms = (
            int(metrics["on_user_turn_completed_delay"] * 1000)
            if "on_user_turn_completed_delay" in metrics
            else None
        )
        # "Caller stops talking" on our clock (the metrics give unix time).
        stopped = metrics.get("stopped_speaking_at")
        turn_started = (
            time.perf_counter() - max(0.0, time.time() - float(stopped)) if stopped else None
        )
        locale = rt.last_stt_language
        live = text
        hear = rt.take_hearing()
        text, locale = await rt.check_language(text, locale)
        seq: asyncio.Future[int] = asyncio.get_event_loop().create_future()
        if hear is not None:
            if text == live:
                rt.spawn(rt.measure_hearing(live, hear, seq))
            else:
                hear.cancel()  # another language: the live words were not the ones used
        says = rt.brain.turn(
            text,
            end_of_speech_ms=eou_ms,
            turn_decision_ms=turn_dec_ms,
            stt_final_ms=stt_ms,
            stt_locale=locale,
            turn_started=turn_started,
            on_caller_seq=lambda n: None if seq.done() else seq.set_result(n),
        )
        said: list[str] = []
        handle = current_speech_handle()
        if handle is not None:
            rt.track_reply(handle, said)
        # Every sentence is checked by the gateway before it comes out of the brain.
        async for chunk in flow_to_speech(says, rt.stop_recording_if_objected):
            if isinstance(chunk, str):
                said.append(chunk)
            yield chunk
        rt.stop_recording_if_objected()
        rt.sync_stt_language()
        if rt.brain.holding_for_person and not rt.silence.holding:
            rt.silence.start_hold(time.monotonic())
        elif not rt.brain.holding_for_person and rt.silence.holding:
            rt.silence.end_hold()
        if rt.brain.pending is not None and rt.brain.pending.reason in (
            "VOICEMAIL",
            "CALL_SCREENER",
        ):
            rt.spawn(rt.on_agent_listening())

    def tts_node(
        self, text: AsyncIterable[str], model_settings: ModelSettings
    ) -> AsyncIterable[rtc.AudioFrame]:
        return self._speak(text, model_settings)

    async def _speak(
        self, text: AsyncIterable[str], model_settings: ModelSettings
    ) -> AsyncIterator[rtc.AudioFrame]:
        rt = self.rt
        it = aiter(text)
        try:
            first = await anext(it)
        except StopAsyncIteration:
            return
        rt.sync_voice(first)  # the voice of the language this reply is written in
        # A whole line whose audio may be kept: replayed if kept, else generated and kept.
        cache_key = rt.audio_cache_key(first)
        pending: asyncio.Future[str] | None = None
        single = False
        if cache_key is not None:
            pending = asyncio.ensure_future(anext(it))
            await asyncio.wait({pending}, timeout=SINGLE_LINE_WAIT_S)
            if pending.done() and isinstance(pending.exception(), StopAsyncIteration):
                single, pending = True, None

        async def spoken() -> AsyncIterator[str]:
            for chunk in (first,):
                rt.tts_characters += len(chunk)
                yield for_speech(chunk, rt.pronouncer) + " "
            if pending is not None:
                try:
                    chunk = await pending
                except StopAsyncIteration:
                    return
                rt.tts_characters += len(chunk)
                yield for_speech(chunk, rt.pronouncer) + " "
            async for chunk in it:
                rt.tts_characters += len(chunk)
                yield for_speech(chunk, rt.pronouncer) + " "

        cached = rt.audio_cache.get(cache_key) if single and cache_key and rt.audio_cache else None
        source: AsyncIterable[rtc.AudioFrame] = (
            cached_frames(*cached)
            if cached
            else Agent.default.tts_node(self, spoken(), model_settings)
        )
        keep: list[rtc.AudioFrame] | None = [] if single and not cached else None
        if cached:
            log.info("fixed line played from the audio cache")
        heard = False
        async for frame in source:
            if keep is not None:
                keep.append(frame)
            if not heard:
                heard = True
                rt.spawn(rt.brain.first_audio())
            yield frame
        # Generated in full (not cut off): keep it for the next call.
        if keep and cache_key and rt.audio_cache is not None:
            f0 = keep[0]
            pcm = b"".join(bytes(f.data) for f in keep)
            with contextlib.suppress(OSError):
                rt.audio_cache.put(cache_key, f0.sample_rate, f0.num_channels, pcm)


async def cached_frames(rate: int, channels: int, pcm: bytes) -> AsyncIterator[rtc.AudioFrame]:
    """Kept audio as 20 ms frames, like a speech provider's output."""
    step = (rate // 50) * channels * 2
    for i in range(0, len(pcm) - len(pcm) % 2, step):
        chunk = pcm[i : i + step]
        n = len(chunk) // (2 * channels)
        if n:
            yield rtc.AudioFrame(
                data=chunk[: n * 2 * channels],
                sample_rate=rate,
                num_channels=channels,
                samples_per_channel=n,
            )


def _mono(frame: rtc.AudioFrame) -> bytes:
    if frame.num_channels == 1:
        return bytes(frame.data)
    data = frame.data
    return b"".join(
        int(data[i]).to_bytes(2, "little", signed=True)
        for i in range(0, len(data), frame.num_channels)
    )


async def typed_line(session: AgentSession, ev: room_io.TextInputEvent) -> None:
    """A typed line (text mode, or the Talk page's box): like LiveKit's default, but a line
    that arrives during the AI disclosure waits for it to finish instead of being dropped (the
    disclosure is never cut off)."""
    await reply_text(session, ev.text)


async def reply_text(session: AgentSession, text: str) -> None:
    """Answers `text` as the caller's turn (a typed line, or words the second listen heard)."""
    current = session.current_speech
    if current is not None and not current.allow_interruptions:
        await current.wait_for_playout()
    async with session._claim_user_turn():  # pyright: ignore[reportPrivateUsage]
        with contextlib.suppress(RuntimeError):
            await session.interrupt()
        session.generate_reply(user_input=text)
