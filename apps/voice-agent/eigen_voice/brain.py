"""One call's turn engine, independent of LiveKit (so it is easy to test).

It holds no business rules. For every caller line it asks the voice gateway what to do; it
streams the model, sends every finished sentence to the gateway's grounding check BEFORE it is
spoken, runs tools only through the gateway and reports what was said. The rules themselves
(redaction, language, consent, handover reasons, tools, grounding) live in the API, shared with
WhatsApp and web chat.
"""

from __future__ import annotations

import asyncio
import contextlib
import copy
import json
import logging
import random
import re
import time
from collections.abc import AsyncIterator, Callable
from dataclasses import dataclass, field
from typing import Any, Literal

from .fillers import FILLER_AFTER_S, FillerPicker, is_bare_ack
from .gateway import (
    CallerResult,
    EndStatus,
    EventKind,
    Gateway,
    Grounding,
    Metrics,
    StartInfo,
    TransferFailure,
    TransferPlan,
    Usage,
)
from .model import (
    Finished,
    Message,
    ModelClient,
    ModelEvent,
    TextDelta,
    ToolCall,
    assistant_message,
)
from .sentences import SentenceBuffer

MAX_TOOL_ROUNDS = 6
#: Tools that only write a note (the caller's wishes). When the model has already spoken in
#: the same answer, the turn ends after saving: no second model round and no "one second".
NOTE_TOOLS = frozenset({"update_requirements"})
#: Searches run at most once per turn: on 9 Dec the model searched four times in a row with
#: other filters after an empty result, and the caller waited six seconds in silence.
ONCE_PER_TURN = frozenset({"search_properties", "search_knowledge"})

SayKind = Literal["speech", "filler", "phrase"]


log = logging.getLogger("eigen_voice.brain")
_INTERRUPTED_RESULT = '{"interrupted":"the caller spoke before this finished"}'


@dataclass(frozen=True)
class Say:
    """Something to speak, in order."""

    text: str
    kind: SayKind


@dataclass
class Pending:
    """What the call does once the current speech has played out."""

    kind: Literal["end", "transfer"]
    status: EndStatus = "COMPLETED"
    reason: str | None = None
    plan: TransferPlan | None = None


@dataclass
class TurnReport:
    """For tests and the evaluation: what happened in the last turn."""

    tools: list[tuple[str, bool]] = field(default_factory=list)
    #: The reply was the one started while the caller paused (head_start).
    head_start: bool = False
    grounding: Grounding = "NOT_NEEDED"
    check_ms: list[float] = field(default_factory=list)
    misses: list[str] = field(default_factory=list)
    handover: str | None = None
    llm_first_token_ms: int | None = None
    total_ms: int | None = None


class _ModelTimeout(Exception):
    pass


def _busy(exc: BaseException) -> bool:
    """The model refused for now (rate limit, quota per minute, overloaded), not for good."""
    response = getattr(exc, "response", None)
    status = getattr(response, "status_code", None)
    return isinstance(status, int) and (status == 429 or 500 <= status < 600)


def _slim_context(text: str) -> str:
    """A past caller turn without its turn context: only the <customer_message> part."""
    start = text.find("<customer_message>")
    if start <= 0 or "<context>" not in text[:start]:
        return text
    return text[start:]


class _ModelFailed(Exception):
    """The model answered with an error (for example a retired model or a refused key)."""


class CallBrain:
    def __init__(
        self,
        start: StartInfo,
        gateway: Gateway,
        model: ModelClient,
        *,
        model_timeout_s: float = 6.0,
        filler_after_s: float = FILLER_AFTER_S,
        can_dial: bool = False,
        clock: Callable[[], float] = time.perf_counter,
        rand: Callable[[], float] = random.random,
    ) -> None:
        self.start = start
        self.gateway = gateway
        self.model = model
        self.locale = start.locale
        self.messages: list[Message] = []
        self.fillers = FillerPicker(start.fillers, rand)
        self.model_timeout_s = model_timeout_s
        self.filler_after_s = filler_after_s
        self._closing: str | None = None
        #: The advisor said goodbye on its own and waits a few seconds for the caller.
        self.closing_wait = False
        #: True while waiting quietly after introducing to a call-screening assistant.
        self.holding_for_person = False
        # Ask for a speak-only answer next to the first one of each turn (see _first_round).
        self._speculate = bool(getattr(model, "can_answer_without_tools", False)) and bool(
            start.tools
        )
        # A waiting line on every question sounds scripted: at most one per turn, never in
        # two turns in a row.
        self._filler_this_turn = False
        self._filler_last_turn = False
        #: True only on a real phone call with a SIP trunk: test and browser calls never ring a
        #: real person.
        self.can_dial = can_dial and not start.testMode and start.mode == "PHONE"
        self.clock = clock
        self.pending: Pending | None = None
        self.recording_allowed = start.recording
        self.awaiting_callback: str | None = None
        self.callback_done = False
        #: v26+ (ADR 0098): a team call back owed after a handover; the model books it, else
        #: finish() still leaves the team a task.
        self.callback_owed: str | None = None
        #: v26+: one transfer per call; a second request while it rings or after it failed is
        #: not dialled (25 Dec: two transfers at once, "no one could pick up" said twice).
        self.transfer_tried = False
        self.ended = False
        self.report = TurnReport()
        self.locales_used: list[str] = [start.locale]
        # Transcript lines are posted in order; the first line of a turn waits for its first
        # audio so it carries the full speed measurements.
        self._queue: list[dict[str, Any]] = []
        self._released = True
        self._turn_started = clock()
        self._first_meta: dict[str, Any] | None = None
        self._post_lock = asyncio.Lock()
        self._sensitive_warned = False
        #: The end of the last reply the caller talked over and never heard (eigen_voice.overlap);
        #: sent with their next words so the gateway can tell the model.
        self.unheard: str | None = None
        #: A reply started while the caller pauses, used only if their turn ends with the same
        #: words (head_start). Off when False.
        self.head_start_on = False
        self._head: tuple[tuple[str, str | None, str | None], asyncio.Task[_Prepared]] | None = None

    # ------------------------------------------------------------------ transcript lines

    def _begin_turn(self, turn_started: float | None) -> None:
        self._turn_started = turn_started if turn_started is not None else self.clock()
        self._released = False
        self._first_meta = None
        self.report = TurnReport()
        self._filler_last_turn = self._filler_this_turn
        self._filler_this_turn = False

    async def _line(self, text: str, **kw: Any) -> None:
        item = {"text": text, **kw}
        async with self._post_lock:
            if self._released:
                await self._post(item)
            else:
                self._queue.append(item)

    async def _post(self, item: dict[str, Any]) -> None:
        # Never changes the item: a post cut off by the caller (the turn is cancelled) used to
        # leave a line without its text in the queue, and every later turn of the call then
        # failed on it (11 Dec call f3b2d77f, KeyError 'text').
        rest = {k: v for k, v in item.items() if k != "text"}
        await self.gateway.agent_line(item["text"], locale=self.locale, **rest)

    async def first_audio(self) -> None:
        """The caller hears the first audio of this reply: release the transcript lines."""
        await self._release(self.clock())

    async def end_turn(self) -> None:
        await self._release(None)

    async def _release(self, audio_at: float | None) -> None:
        async with self._post_lock:
            if self._released:
                return
            self._released = True
            queue, self._queue = self._queue, []
            for i, item in enumerate(queue):
                if i == 0:
                    m: Metrics = item.get("metrics") or Metrics()
                    approved = (self._first_meta or {}).get("approved_at")
                    if audio_at is not None:
                        m.totalMs = int((audio_at - self._turn_started) * 1000)
                        if approved is not None:
                            m.ttsFirstAudioMs = int((audio_at - approved) * 1000)
                    elif approved is not None:
                        m.totalMs = int((approved - self._turn_started) * 1000)
                    item["metrics"] = m
                    self.report.total_ms = m.totalMs
                try:
                    await self._post(item)
                except Exception as e:  # one lost transcript line never stops the call
                    log.warning("transcript line not saved: %s", type(e).__name__)

    async def _phrase(self, key: str) -> Say:
        text = self.start.phrase(key, self.locale)
        await self._spoken_line(text)
        return Say(text, "phrase")

    def _add_usage(self, f: Finished) -> None:
        if self._usage is None:
            self._usage = Usage(model=f.model, inputTokens=0, outputTokens=0)
        self._usage.inputTokens += f.input_tokens
        self._usage.outputTokens += f.output_tokens
        self._usage.cachedInputTokens += f.cached_tokens

    async def _spoken_line(self, text: str, **kw: Any) -> None:
        self._closing = None  # only a checked goodbye as the last line ends the call
        # Model usage rides on the next line (the API adds its cost to the call).
        if self._usage is not None:
            kw.setdefault("usage", self._usage)
            self._usage = None
        if self._first_meta is None:
            self._first_meta = {"approved_at": self.clock()}
            kw.setdefault(
                "metrics",
                Metrics(
                    endOfSpeechMs=self._eos_ms,
                    turnDecisionMs=self._turn_decision_ms,
                    sttFinalMs=self._stt_ms,
                ),
            )
        await self._line(text, **kw)

    _eos_ms: int | None = None
    _turn_decision_ms: int | None = None
    _stt_ms: int | None = None
    _usage: Usage | None = None

    # ------------------------------------------------------------------ call lifecycle

    async def opening(self) -> Say:
        """The first thing every call says: company, AI assistant, recording notice."""
        text = self.start.opening
        await self.gateway.agent_line(text, locale=self.locale)
        return Say(text, "phrase")

    async def event(self, kind: EventKind) -> None:
        await self.gateway.event(kind)

    def take_pending(self) -> Pending | None:
        p, self.pending = self.pending, None
        return p

    async def turn(
        self,
        text: str,
        *,
        end_of_speech_ms: int | None = None,
        turn_decision_ms: int | None = None,
        stt_final_ms: int | None = None,
        stt_locale: str | None = None,
        turn_started: float | None = None,
        on_caller_seq: Callable[[int], None] | None = None,
    ) -> AsyncIterator[Say]:
        """One caller line, start to finish. Yields what to speak, already checked.
        `on_caller_seq` gets the caller line's transcript number once it is saved."""
        self._begin_turn(turn_started)
        self._eos_ms = end_of_speech_ms
        self._turn_decision_ms = turn_decision_ms
        self._stt_ms = stt_final_ms
        self._closing = None
        self.closing_wait = False  # the caller spoke: the conversation goes on
        try:
            async for say in self._turn(text, stt_final_ms, stt_locale, on_caller_seq):
                yield say
            if self._closing == "NOW" and self.pending is None:
                # The caller said they were done and the advisor said goodbye: hang up once
                # it is spoken (9 Dec: "Goodbye!" and then "Hello? Are you still there?").
                self.pending = Pending("end", "COMPLETED", "GOODBYE")
            elif self._closing == "WAIT" and self.pending is None:
                # A goodbye on the advisor's own: the buyer may still want to ask something.
                # Keep listening; a few quiet seconds end the call (close_after_goodbye).
                self.closing_wait = True
        finally:
            self._sensitive_warned = False
            await self.end_turn()

    # ------------------------------------------------------------------ head start

    def head_start(self, text: str, stt_locale: str | None) -> None:
        """Starts the reply while the caller pauses (owner, 16 Dec: "it should be instant, like
        a human"). The gateway answers a draft of the turn (nothing saved) and the model starts
        on it; its words are held, never spoken or checked, until the turn ends. If the turn
        ends with the same words, language and unheard note, and the saved turn's answer is
        the draft's, the held reply is used: the wait for the end of the turn and the model's
        first words overlap. Otherwise it is dropped and the turn runs as before."""
        text = text.strip()
        if (
            not self.head_start_on
            or not text
            or self.ended
            or self.pending is not None
            or self.awaiting_callback
            or self.holding_for_person
        ):
            return
        key = (text, stt_locale, self.unheard)
        if self._head is not None and self._head[0] == key:
            return
        self.cancel_head_start()
        self._head = (key, asyncio.ensure_future(self._prepare(text, stt_locale, self.unheard)))

    def cancel_head_start(self) -> None:
        """The caller spoke again (or the turn went another way): drop the held reply."""
        head, self._head = self._head, None
        if head is not None:
            asyncio.ensure_future(_discard(head[1]))

    async def _prepare(self, text: str, stt_locale: str | None, unheard: str | None) -> _Prepared:
        base = copy.deepcopy(self.messages)
        res = await self.gateway.caller(text, None, stt_locale, unheard=unheard, draft=True)
        if res.action != "RESPOND" or res.sayFirst:
            return _Prepared(res, base, None, None)
        messages = copy.deepcopy(base)
        _close_dangling(messages)
        _add_caller_message(messages, res.modelMessage)
        if self._speculate and getattr(self.model, "spare_affordable", True):
            stream = await self._first_round(messages)
        else:
            stream = (await self._primed(messages), [])
        return _Prepared(res, base, messages, stream)

    async def _primed(self, messages: list[Message]) -> AsyncIterator[ModelEvent]:
        """A model answer already asked for (its first event read), to replay later."""
        main = self.model.stream(
            self.start.system, messages, self.start.tools, self.start.model.maxTokens
        )
        try:
            first = await asyncio.wait_for(anext(main), timeout=self.model_timeout_s)
        except StopAsyncIteration:
            return _replay([], None)
        except Exception as exc:  # noqa: BLE001 - the usual timeout/failure handling decides
            await _aclose(main)
            return _raising(exc)
        return _replay([first], main)

    async def _take_head(
        self, text: str, stt_locale: str | None, unheard: str | None, res: CallerResult
    ) -> _Prepared | None:
        """The held reply, if it was made from exactly this turn; else None (and dropped)."""
        head, self._head = self._head, None
        if head is None:
            if self.head_start_on:
                log.info("head start: none")
            return None
        if head[0] != (text.strip(), stt_locale, unheard) or res.action != "RESPOND":
            # Reasons only, never the words (speed measurement, 16 Dec).
            why = "words differ" if head[0][0] != text.strip() else "language or note differ"
            log.info("head start: dropped, %s", why if res.action == "RESPOND" else "no reply")
            await _discard(head[1])
            return None
        try:
            prepared = await head[1]
        except Exception:  # noqa: BLE001 - no head start: the turn runs as before
            log.info("head start: dropped, failed")
            return None
        # Same answer from the saved turn, and the conversation unchanged since it started.
        if (
            prepared.stream is None
            or prepared.base != self.messages
            or prepared.res.model_dump(exclude={"seq"}) != res.model_dump(exclude={"seq"})
        ):
            log.info(
                "head start: dropped, %s",
                "history changed" if prepared.base != self.messages else "answer differs",
            )
            await _close_prepared(prepared)
            return None
        log.info("head start: used")
        return prepared

    async def _turn(
        self,
        text: str,
        stt_final_ms: int | None,
        stt_locale: str | None,
        on_caller_seq: Callable[[int], None] | None = None,
    ) -> AsyncIterator[Say]:
        unheard, self.unheard = self.unheard, None
        res = await self.gateway.caller(text, stt_final_ms, stt_locale, unheard=unheard)
        prepared = await self._take_head(text, stt_locale, unheard, res)
        if on_caller_seq is not None:
            on_caller_seq(res.seq)
        if res.action == "END_VOICEMAIL":
            # An answering machine picked up (or screener said unavailable): hang up, say nothing.
            self.holding_for_person = False
            self.pending = Pending("end", "NO_ANSWER", res.reason or "VOICEMAIL")
            self.awaiting_callback = None
            return
        if res.action == "HOLD":
            self.holding_for_person = True
            return
        if res.action == "SCREENED":
            self.holding_for_person = True
            self._set_locale(res.locale)
            for line in res.sayFirst:
                await self._spoken_line(line)
                yield Say(line, "phrase")
            return
        self.holding_for_person = False
        self._set_locale(res.locale)
        sensitive_phrase = self.start.phrase("sensitiveStop", self.locale)
        for line in res.sayFirst:
            if self._sensitive_warned and line == sensitive_phrase:
                continue  # already said while the caller was speaking
            await self._spoken_line(line)
            yield Say(line, "phrase")
        if res.stopRecording:
            self.recording_allowed = False

        if res.action == "END":
            # The gateway's polite goodbye was said above (an abusive caller): hang up once
            # it is spoken, nothing more.
            self.pending = Pending("end", "COMPLETED", res.reason or "ENDED")
            self.awaiting_callback = None
            return
        if res.action == "END_DONT_CALL":
            yield await self._phrase("dontCallConfirm")
            self.pending = Pending("end", "COMPLETED", "DONT_CALL")
            self.awaiting_callback = None
            return
        if self.awaiting_callback:
            # The caller just told us when to call back.
            reason = self.awaiting_callback
            self.awaiting_callback = None
            booked = await self.gateway.callback(text, reason)
            self.callback_done = True
            if booked:
                yield await self._phrase("callbackNoted")
            # Declined ("No, I don't need"): no call back is promised, just a warm goodbye.
            yield await self._phrase("goodbye")
            self.pending = Pending("end", "COMPLETED", "CALLBACK" if booked else "DECLINED")
            return
        if res.action == "HANDOVER":
            if self.start.honestHandover:
                # The model answers the next words, so it must know what was asked.
                self._close_dangling_tool_calls()
                self._add_caller_text(res.modelMessage)
                if self.transfer_tried:
                    # One try per call: the model answers them instead of silence.
                    async for say in self._respond():
                        yield say
                    return
            async for say in self.handover(res.reason or "CUSTOMER_ASKED"):
                yield say
            return

        if prepared is not None and prepared.messages is not None:
            # The held reply was made from this very turn: its history becomes the call's.
            self.messages = prepared.messages
            self.report.head_start = True
            async for say in self._respond(prepared.stream):
                yield say
            return
        self._close_dangling_tool_calls()
        self._add_caller_text(res.modelMessage)
        if res.action == "SAY":
            # The gateway chose a fixed line (the lead line after "yes, speaking"): already
            # spoken above; the model only needs to know it was said.
            self.messages.append(assistant_message(" ".join(res.sayFirst), []))
            return
        async for say in self._respond():
            yield say

    def _add_caller_text(self, text: str) -> None:
        _add_caller_message(self.messages, text)

    def _set_locale(self, locale: str) -> None:
        self.locale = locale
        if locale not in self.locales_used:
            self.locales_used.append(locale)

    # ------------------------------------------------------------------ the model loop

    def _close_dangling_tool_calls(self) -> None:
        _close_dangling(self.messages)

    async def _respond(
        self,
        prepared: tuple[AsyncIterator[ModelEvent], list[ToolCall]] | None = None,
    ) -> AsyncIterator[Say]:
        retried = False
        timeouts = 0
        rounds = 0
        # Something the caller heard in this turn (a sentence or a waiting line).
        spoke = False
        heard: list[str] = []  # sentences the caller heard this turn
        # Sentences already said in this turn: after a lookup the model often starts its next
        # round with the sentence it said before the lookup ("Riverside Greens, achha!").
        said_before: set[str] = set()

        def key_of(sentence: str) -> str:
            return re.sub(r"[^\w]+", " ", sentence.lower()).strip()

        def repeated(sentence: str) -> bool:
            # A bare "Great, Sir." right after the filler ("Got it.") would be a second
            # acknowledgement in a row: the model does not know the filler was said.
            if self._filler_this_turn and not heard and is_bare_ack(sentence):
                return True
            return key_of(sentence) in said_before

        tools_run: set[str] = set()

        while rounds < MAX_TOOL_ROUNDS:
            rounds += 1
            text_all = ""
            calls: list[ToolCall] = []
            failed: list[str] | None = None
            started = self.clock()
            first_token_ms: int | None = None
            spoke_now = False  # the caller heard a sentence from this round
            # Whole sentences only: cutting the first one at a comma for speed made the
            # speech engine start its intonation again mid-sentence, which sounds read out
            # (Sarvam: "a mid-sentence split breaks intonation"). The prompt opens most turns
            # with a short reaction sentence instead, so the first audio still comes early.
            # docs/voice/experiments.md #14.
            buffer = SentenceBuffer()
            note_calls: list[ToolCall] = []
            # The speak-only spare doubles the first request of every turn: it runs when it is
            # cheap too (its own stored instructions, with tool calls off). Without that, a
            # notes-only answer gets a follow-up round instead, about a second slower (11 Dec:
            # "it is responding very late" after the spare was switched off for cost).
            if prepared is not None:
                # The head start's answer, already under way (see head_start).
                stream, note_calls = prepared
                prepared = None
            elif (
                rounds == 1
                and not retried
                and self._speculate
                and getattr(self.model, "spare_affordable", True)
            ):
                stream, note_calls = await self._first_round(self.messages)
            else:
                stream = self.model.stream(
                    self.start.system, self.messages, self.start.tools, self.start.model.maxTokens
                )
            try:
                first = True
                while True:
                    try:
                        ev = await self._next(stream, first)
                    except StopAsyncIteration:
                        break
                    first = False
                    if isinstance(ev, TextDelta):
                        if first_token_ms is None:
                            first_token_ms = int((self.clock() - started) * 1000)
                            self.report.llm_first_token_ms = first_token_ms
                        text_all += ev.text
                        for sentence in buffer.push(ev.text):
                            if repeated(sentence):
                                continue
                            said = await self._checked(sentence, retried, first_token_ms)
                            if isinstance(said, list):
                                failed = said
                                break
                            if said:
                                spoke = spoke_now = True
                                heard.append(said.text)
                                said_before.add(key_of(sentence))
                                yield said
                        if failed:
                            break
                    elif isinstance(ev, ToolCall):
                        calls.append(ev)
                    else:
                        self._add_usage(ev)
            except _ModelTimeout:
                timeouts += 1
                rest = getattr(self.model, "rest_slow", None)
                if callable(rest):
                    rest()  # the retry goes to the backup model, not the one that stalled
                await self.gateway.event("MODEL_TIMEOUT" if timeouts == 1 else "MODEL_FAILED")
                if timeouts == 1:
                    filler = self.fillers.pick(self.locale)
                    if filler:
                        await self._spoken_line(filler)
                        yield Say(filler, "filler")
                    rounds -= 1
                    continue
                async for say in self.handover("MODEL_FAILED"):
                    yield say
                return
            except _ModelFailed:
                # Retrying will not help (wrong model name, refused key...): hand over at once.
                await self.gateway.event("MODEL_FAILED")
                async for say in self.handover("MODEL_FAILED"):
                    yield say
                return
            finally:
                await _aclose(stream)
            # A first answer that only saved a note: its words came from the speak-only answer.
            calls = note_calls + calls

            if not failed:
                for sentence in buffer.flush():
                    if repeated(sentence):
                        continue
                    said = await self._checked(sentence, retried, first_token_ms)
                    if isinstance(said, list):
                        failed = said
                        break
                    if said:
                        spoke = spoke_now = True
                        heard.append(said.text)
                        said_before.add(key_of(sentence))
                        yield said

            if failed:
                self.report.misses = failed
                if not retried:
                    # Regenerate once with the correction note; what was said stays said.
                    retried = True
                    self.messages.append(assistant_message(text_all, calls))
                    blocks: list[dict[str, Any]] = [
                        {"type": "tool_result", "toolUseId": c.id, "content": '{"skipped":true}'}
                        for c in calls
                    ]
                    blocks.append(
                        {
                            "type": "text",
                            "text": self.start.correction.replace("{{misses}}", ", ".join(failed)),
                        }
                    )
                    self.messages.append({"role": "user", "content": blocks})
                    rounds -= 1
                    continue
                self.report.grounding = "FAILED"
                if heard:
                    # The caller already heard a reply this turn; the blocked sentence is just
                    # dropped. "I have no sure answer, shall I connect you?" after "so it's for
                    # investment" made no sense (10 Dec call 26eaac10: a guessed budget).
                    self.messages.append(assistant_message(" ".join(heard), []))
                    return
                fallback = self.start.phrase("fallback", self.locale)
                await self._spoken_line(fallback, grounding="FAILED", misses=failed)
                self.messages.append(assistant_message(fallback, []))
                yield Say(fallback, "phrase")
                return

            self.messages.append(assistant_message(text_all, calls))
            if not calls:
                return

            results: list[dict[str, Any]] = []
            handover: str | None = None
            for call in calls:
                if call.name in ONCE_PER_TURN and call.name in tools_run:
                    results.append(_skipped(call, "already searched in this turn"))
                    continue
                tools_run.add(call.name)
                async for item in self._run_tool(call):
                    if isinstance(item, Say):
                        spoke = True
                        yield item
                    else:
                        results.append(item[0])
                        handover = handover or item[1]
            self.messages.append({"role": "user", "content": results})
            if handover:
                async for say in self.handover(handover, spoke=spoke_now):
                    yield say
                return
            if spoke_now and all(c.name in NOTE_TOOLS for c in calls):
                # The caller already heard the answer and the note is saved: a second round
                # would only add a pause and a "one second" (seen on 9 Dec).
                return
            # The lookups are quick, but each one needs another model round (about a second):
            # say "let me check" now rather than leave the caller in silence.
            if not spoke:
                filler = await self._waiting_line()
                if filler:
                    spoke = True
                    yield filler

    async def _first_round(
        self, messages: list[Message]
    ) -> tuple[AsyncIterator[ModelEvent], list[ToolCall]]:
        """The turn's first model answer, with a speak-only answer asked for at the same time.

        Asked for a detail ("Two BHK", "Whitefield"), the model's first answer is usually only
        a note to save, with no words; the words came a whole model round later, after a "one
        second" (9 Dec call: 3 to 4.7 s before the answer). Now a second answer that may only
        speak runs alongside. If the first answer only saves notes, the caller hears the second
        answer's words at once and the notes are saved with them. Otherwise the second answer
        is dropped and the turn goes on exactly as before. Returns the stream to speak from
        and the note calls to run with it.
        """
        args = (self.start.system, messages, self.start.tools, self.start.model.maxTokens)
        main = self.model.stream(*args)
        spare = self.model.stream(*args, speak_only=True)  # type: ignore[call-arg]
        spare_first = asyncio.ensure_future(anext(spare))
        seen: list[ModelEvent] = []

        def drop_spare() -> None:
            asyncio.ensure_future(_drop(spare_first, spare))

        try:
            while True:
                try:
                    ev = await asyncio.wait_for(anext(main), timeout=self.model_timeout_s)
                except StopAsyncIteration:
                    break
                seen.append(ev)
                if isinstance(ev, TextDelta):
                    break  # the main answer speaks: use it as it streams
        except Exception as exc:  # noqa: BLE001 - the usual timeout/failure handling decides
            drop_spare()
            await _aclose(main)
            return _raising(exc), []
        calls = [e for e in seen if isinstance(e, ToolCall)]
        texts = any(isinstance(e, TextDelta) for e in seen)
        if texts or not calls or any(c.name not in NOTE_TOOLS for c in calls):
            drop_spare()
            return _replay(seen, main), []
        # Notes only, no words: speak the spare answer.
        try:
            first = await asyncio.wait_for(spare_first, timeout=self.model_timeout_s)
        except Exception:  # noqa: BLE001 - no spare answer: the next round speaks, as before
            drop_spare()
            return _replay(seen, None), []
        for e in seen:
            if isinstance(e, Finished):
                self._add_usage(e)
        return _replay([first], spare), calls

    async def _next(self, stream: AsyncIterator[ModelEvent], first: bool) -> ModelEvent:
        try:
            if not first:
                return await anext(stream)
            return await asyncio.wait_for(anext(stream), timeout=self.model_timeout_s)
        except TimeoutError as exc:
            if not first:
                raise _ModelFailed(str(exc)) from exc
            raise _ModelTimeout() from exc
        except StopAsyncIteration:
            raise
        except Exception as exc:  # noqa: BLE001 - any model error ends the same safe way
            log.warning("model request failed: %s", str(exc)[:400])
            if first and _busy(exc):
                # Busy or over its per-minute quota (429/5xx) before saying anything: a short
                # filler and one more try, as for a slow answer. On 10 Dec a busy model handed
                # an English caller to a person twice, outside working hours.
                raise _ModelTimeout() from exc
            raise _ModelFailed(str(exc)) from exc

    async def _checked(
        self,
        sentence: str,
        retried: bool,
        first_token_ms: int | None,
    ) -> Say | list[str] | None:
        """Checks one sentence; returns it to speak, the misses, or None for an empty one."""
        clean = sentence.replace("[UNSURE]", "").strip()
        if not clean:
            return None
        report = await self.gateway.check(clean, retried)
        self.report.check_ms.append(report.ms)
        if not report.ok:
            return [m.text for m in report.misses] or ["?"]
        grounding: Grounding = "PASSED_ON_RETRY" if retried else "PASSED"
        self.report.grounding = grounding
        is_first = self._first_meta is None
        metrics = Metrics(
            endOfSpeechMs=self._eos_ms if is_first else None,
            turnDecisionMs=self._turn_decision_ms if is_first else None,
            sttFinalMs=self._stt_ms if is_first else None,
            llmFirstTokenMs=first_token_ms,
            groundingMs=int(round(report.ms)),
        )
        await self._spoken_line(clean, grounding=grounding, metrics=metrics)
        self._closing = report.closing
        return Say(clean, "speech")

    async def _waiting_line(self) -> Say | None:
        """A short "let me check" line, at most once per turn and never in two turns in a row
        (one on every question sounds scripted)."""
        if self._filler_this_turn or self._filler_last_turn:
            return None
        filler = self.fillers.pick(self.locale)
        if not filler:
            return None
        self._filler_this_turn = True
        await self._spoken_line(filler)  # as the turn's first line it carries the STT time
        return Say(filler, "filler")

    async def _run_tool(
        self, call: ToolCall
    ) -> AsyncIterator[Say | tuple[dict[str, Any], str | None]]:
        task = asyncio.ensure_future(self.gateway.tool(call.name, call.input, self.locale))
        done, _ = await asyncio.wait({task}, timeout=self.filler_after_s)
        if not done:
            filler = await self._waiting_line()
            if filler:
                yield filler
        out = await task
        self.report.tools.append((call.name, out.ok))
        if call.name == "schedule_callback" and out.ok:
            self.callback_done = True
        block: dict[str, Any] = {
            "type": "tool_result",
            "toolUseId": call.id,
            "content": json.dumps(out.result, ensure_ascii=False),
        }
        if not out.ok:
            block["isError"] = True
        yield (block, out.handover.reason if out.handover else None)

    # ------------------------------------------------------------------ handing over

    async def handover(
        self, reason: str, needs: str | None = None, *, spoke: bool = False
    ) -> AsyncIterator[Say]:
        honest = self.start.honestHandover
        if honest and self.transfer_tried:
            # One try per call (ADR 0098): the model's own words this turn carry on.
            await self.gateway.transfer(reason, needs, self.locale)  # recorded, never dialled
            return
        self.report.handover = reason
        plan = await self.gateway.transfer(reason, needs, self.locale)
        if plan.target:
            self.transfer_tried = True
        if plan.target and self.can_dial:
            # v26+: the model already said whom it connects; else the named line, never "a
            # team member" when the caller asked for someone (owner, 25 Dec call).
            if not (honest and spoke):
                yield await self._transfer_line(plan.say, "transferring")
            self.pending = Pending("transfer", reason=reason, plan=plan)
            return
        if plan.target:
            # Test and browser calls: the transfer is shown, never dialled.
            if not (honest and spoke):
                yield await self._transfer_line(plan.say, "transferring")
            failed = await self.gateway.transfer_result(False, "NO_ANSWER", self.locale)
            yield await self._transfer_line(failed, "transferFailed")
        elif plan.outsideHours:
            yield await self._phrase("outsideHours")
        else:
            # Nobody on the team can take a call now: the team calls back, never "connecting"
            # or "nobody picked up" (owner, 10 Dec). Prompt versions before v11 lack the line.
            has_line = bool(self.start.phrases.get(self.locale, {}).get("teamCallsBack"))
            say = await self._phrase("teamCallsBack" if has_line else "transferFailed")
            self._remember(say.text)
            yield say
        self._owe_callback(reason)

    def _owe_callback(self, reason: str) -> None:
        if self.start.honestHandover:
            # The caller's next words go to the model, which books the call back or answers
            # what they really want ("I don't want the team, I want the founder").
            self.callback_owed = reason
        else:
            self.awaiting_callback = reason

    async def _transfer_line(self, text: str | None, key: str) -> Say:
        """v26+: the gateway's named line when it gave one, else the fixed phrase."""
        if self.start.honestHandover and text:
            await self._spoken_line(text)
            say = Say(text, "phrase")
        else:
            say = await self._phrase(key)
        if self.start.honestHandover:
            self._remember(say.text)
        return say

    def _remember(self, text: str) -> None:
        """A fixed line the caller heard, so the model knows it was said (v26+)."""
        last = self.messages[-1] if self.messages else None
        if (
            last
            and last.get("role") == "assistant"
            and not any(b.get("type") == "tool_use" for b in last.get("content", []))
        ):
            last.setdefault("content", []).append({"type": "text", "text": text})
            return
        self.messages.append(assistant_message(text, []))

    async def transfer_finished(
        self, answered: bool, reason: str, failure: TransferFailure = "NO_ANSWER"
    ) -> AsyncIterator[Say]:
        """After a real warm transfer attempt (25 seconds at most)."""
        failed = await self.gateway.transfer_result(answered, failure, self.locale)
        if answered:
            return
        self._begin_turn(None)
        try:
            yield await self._transfer_line(failed, "transferFailed")
            self._owe_callback(reason)
        finally:
            await self.end_turn()

    async def keypad_zero(self) -> AsyncIterator[Say]:
        await self.gateway.event("KEYPAD_0")
        self._begin_turn(None)
        try:
            async for say in self.handover("CUSTOMER_ASKED"):
                yield say
        finally:
            await self.end_turn()

    # ------------------------------------------------------------------ timers and guards

    async def close_after_goodbye(self) -> None:
        """The caller stayed quiet after the advisor's goodbye: hang up without another word."""
        self.closing_wait = False
        self.pending = Pending("end", "COMPLETED", "GOODBYE")

    async def hold_expired(self) -> None:
        """Call-screener hold limit reached without a person speaking: hang up, no message."""
        self.holding_for_person = False
        self.pending = Pending("end", "NO_ANSWER", "CALL_SCREENER")

    async def ringing_line(self) -> Say | None:
        """v26+: "It's ringing, just a moment please." while the team member's phone rings."""
        if not self.start.honestHandover or not self.start.phrase("transferRinging", self.locale):
            return None
        return await self._phrase("transferRinging")

    async def silence_prompt(self) -> Say:
        await self.gateway.event("SILENCE_PROMPT")
        return await self._phrase("silencePrompt")

    async def not_heard(self, streak: int, repeat: str = "") -> Say:
        """The caller spoke but no words came through (see NotHeardTracker): first "Yes, I'm
        here" with the last question again (already checked when first said), then "not clear,
        please say it again"."""
        await self.gateway.event("NOT_HEARD")
        if streak == 1:
            text = " ".join(t for t in (self.start.phrase("notHeard", self.locale), repeat) if t)
        else:
            text = self.start.phrase("notHeardAgain", self.locale)
        if text:  # prompt versions before v15 have no such phrases
            await self._spoken_line(text)
        return Say(text, "phrase")

    async def line_check(self, repeat: str) -> Say:
        """The caller only asked "hello? can you hear me?" after talking over a reply: "Yes, I'm
        here" and the question they missed, at once (fixed phrase plus a line already checked)."""
        text = " ".join(t for t in (self.start.phrase("notHeard", self.locale), repeat) if t)
        if text:
            await self._spoken_line(text)
        return Say(text, "phrase")

    async def silence_end(self) -> Say:
        await self.gateway.event("SILENCE_END")
        self.pending = Pending("end", "COMPLETED", "SILENCE")
        return await self._phrase("silenceGoodbye")

    async def length_warning(self) -> Say:
        await self.gateway.event("MAX_LENGTH_WARNING")
        return await self._phrase("maxLengthWarning")

    async def length_end(self) -> Say:
        await self.gateway.event("MAX_LENGTH_END")
        self.pending = Pending("end", "COMPLETED", "MAX_LENGTH")
        return await self._phrase("maxLengthGoodbye")

    async def sensitive_interrupt(self) -> Say | None:
        """The caller is saying an Aadhaar/card number: stop them gently (once per line)."""
        if self._sensitive_warned:
            return None
        self._sensitive_warned = True
        await self.gateway.event("SENSITIVE_INTERRUPTED")
        text = self.start.phrase("sensitiveStop", self.locale)
        await self.gateway.agent_line(text, locale=self.locale)
        return Say(text, "phrase")

    async def finish(
        self,
        status: EndStatus = "COMPLETED",
        reason: str | None = None,
        *,
        stt_seconds: float = 0.0,
        tts_characters: int = 0,
    ) -> None:
        """Ends the call once (after-call work then runs in the API's worker)."""
        if self.ended:
            return
        self.ended = True
        owed = self.awaiting_callback or self.callback_owed
        if owed and not self.callback_done:
            # The caller left before giving a time: still create the callback task.
            await self.gateway.callback(None, owed)
        await self.gateway.end(
            status,
            reason,
            stt_seconds=stt_seconds,
            tts_characters=tts_characters,
            speech_provider=self.start.speech.provider,
        )


async def _aclose(stream: AsyncIterator[ModelEvent]) -> None:
    close = getattr(stream, "aclose", None)
    if close:
        # Closing a broken stream must not hide the turn.
        with contextlib.suppress(Exception):
            await close()


async def _replay(
    first: list[ModelEvent], rest: AsyncIterator[ModelEvent] | None
) -> AsyncIterator[ModelEvent]:
    """Events already read, then the rest of the stream."""
    try:
        for e in first:
            yield e
        if rest is not None:
            async for e in rest:
                yield e
    finally:
        if rest is not None:
            await _aclose(rest)


def _add_caller_message(messages: list[Message], text: str) -> None:
    """The caller's words as the next user message. After a turn that ended on a saved note
    the last message holds the tool results: the words join it (one user message, as every
    model expects after a tool call)."""
    # Earlier turns keep only the caller's words: their context block (requirement, notes,
    # stage) is out of date and was sent again with every request (11 Dec, cost).
    for m in messages:
        if m.get("role") != "user":
            continue
        for b in m.get("content", []):
            if b.get("type") == "text":
                b["text"] = _slim_context(b.get("text", ""))
    block = {"type": "text", "text": text}
    last = messages[-1] if messages else None
    if (
        last
        and last.get("role") == "user"
        and last.get("content")
        and all(b.get("type") == "tool_result" for b in last["content"])
    ):
        last["content"].append(block)
        return
    messages.append({"role": "user", "content": [block]})


def _close_dangling(messages: list[Message]) -> None:
    """The caller can interrupt while a lookup runs: the reply is dropped before its tool
    result is written. Every tool call must have a result, or the model refuses the whole
    history on every later turn (Gemini 400: each turn "model failed", seen on 8 Dec)."""
    if not messages or messages[-1].get("role") != "assistant":
        return
    ids = [b["id"] for b in messages[-1]["content"] if b.get("type") == "tool_use"]
    if ids:
        messages.append(
            {
                "role": "user",
                "content": [
                    {
                        "type": "tool_result",
                        "toolUseId": i,
                        "content": _INTERRUPTED_RESULT,
                        "isError": True,
                    }
                    for i in ids
                ],
            }
        )


@dataclass
class _Prepared:
    """A head start: the draft turn's answer and, when it goes to the model, the history with
    the caller's words added and the model's answer under way."""

    res: CallerResult
    #: The conversation when it started: used only if it is still the same.
    base: list[Message]
    messages: list[Message] | None
    stream: tuple[AsyncIterator[ModelEvent], list[ToolCall]] | None


async def _close_prepared(prepared: _Prepared) -> None:
    if prepared.stream is not None:
        await _aclose(prepared.stream[0])


async def _discard(task: asyncio.Task[_Prepared]) -> None:
    """Stops a head start nobody will use (its model request is closed)."""
    if not task.done():
        task.cancel()
    try:
        prepared = await task
    except BaseException:  # noqa: BLE001 - cancelled or failed: nothing to close
        return
    await _close_prepared(prepared)


async def _raising(exc: BaseException) -> AsyncIterator[ModelEvent]:
    raise exc
    yield  # pragma: no cover - makes this an async generator


async def _drop(first: asyncio.Future[ModelEvent], stream: AsyncIterator[ModelEvent]) -> None:
    """Stops an answer nobody will hear (its request is closed)."""
    first.cancel()
    with contextlib.suppress(BaseException):
        await first
    await _aclose(stream)


def _skipped(call: ToolCall, reason: str) -> dict[str, Any]:
    note = f"Not run: {reason}. Answer the caller now with what you already have."
    return {
        "type": "tool_result",
        "toolUseId": call.id,
        "content": json.dumps({"skipped": True, "note": note}),
    }
