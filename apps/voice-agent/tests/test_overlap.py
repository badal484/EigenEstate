"""Talking over the advisor (11 Dec call): listening words never stop it, and a real
interruption tells the gateway what the caller missed."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any

import pytest

from eigen_voice.agent import CallRuntime
from eigen_voice.brain import CallBrain
from eigen_voice.model import GatewayFakeModel
from eigen_voice.overlap import install_backchannel_guard, unheard_part
from eigen_voice.silence import only_backchannel

from .fakes import FakeGateway, start_info

# ------------------------------------------------------------------ listening words


@pytest.mark.parametrize(
    "text",
    ["Yes. Yes.", "yes yes", "Okay. Okay.", "Haan ji", "हाँ जी।", "Hmm, achha", "Yeah. Yes."],
)
def test_listening_words(text: str) -> None:
    assert only_backchannel(text)


@pytest.mark.parametrize(
    "text",
    ["", "Yes. One.", "No no", "Wait", "Hello?", "Yes, tomorrow", "nahi", "ruko ruko", "Yes 10"],
)
def test_words_that_must_stop_the_advisor(text: str) -> None:
    assert not only_backchannel(text)


# ------------------------------------------------------------------ what was not heard


def test_unheard_part() -> None:
    said = "Our team will call you with the right options. When are you free? "
    assert unheard_part(said, "Our team will call you") == (
        "with the right options. When are you free?"
    )
    # Cut inside a word: that word was not heard.
    assert unheard_part(said, "Our team will call you with the right options. When are y") == (
        "you free?"
    )
    assert unheard_part(said, said) == ""
    assert unheard_part(said, "") == said.strip()
    # Heard text that does not line up: the sentence the cut fell in counts as not heard.
    assert unheard_part(said, "Something else entirely") == said.strip()


def test_unheard_part_survives_pronunciation_fixes() -> None:
    """Owner, 11 Dec: "it stops and it skips the whole line". The speech engine got
    "Vhite field" for "Whitefield", so the words never lined up and the missed question
    was dropped without a word to the model."""
    said = "Riverside Greens in Whitefield is ready to move. When are you free to talk? "
    heard = "Riverside Greens in Vhite field is ready to move. When are"
    assert unheard_part(said, heard) == "When are you free to talk?"
    # Cut in the first sentence: all of it counts as not heard.
    assert unheard_part(said, "Riverside Greens in Vhite") == said.strip()
    # Hindi, with the danda as the sentence end.
    said_hi = "जी, समझ गया। आपका बजट कितना है? "
    assert unheard_part(said_hi, "जी, समझ गया। आपका बजट कित्ना") == "आपका बजट कितना है?"


# ------------------------------------------------------------------ the guard


class FakeSpeech:
    def __init__(self, talking: bool = True) -> None:
        self._done = not talking
        self.interrupted = False
        self.allow_interruptions = True

    def done(self) -> bool:
        return self._done


class FakeActivity:
    def __init__(self) -> None:
        self.paused = 0
        self.committed: list[str] = []
        self._current_speech: FakeSpeech | None = FakeSpeech()
        self._audio_recognition = SimpleNamespace(_current_transcript="")
        self._paused_speech: object | None = None
        self.resumed: list[float] = []

    def _interrupt_by_audio_activity(self) -> None:
        self.paused += 1

    def on_end_of_turn(self, info: Any) -> bool:
        self.committed.append(info.new_transcript)
        return True

    def _start_false_interruption_timer(self, timeout: float) -> None:
        self.resumed.append(timeout)


class FakeSession:
    def __init__(self) -> None:
        self._activity = FakeActivity()
        self.cleared = 0

    def clear_user_turn(self) -> None:
        self.cleared += 1


async def test_listening_words_do_not_stop_the_advisor() -> None:
    session = FakeSession()
    dropped: list[str] = []
    assert install_backchannel_guard(session, dropped.append)
    act = session._activity

    act._audio_recognition._current_transcript = "Yes. Yes."
    act._interrupt_by_audio_activity()
    assert act.paused == 0  # kept talking

    act._paused_speech = object()  # e.g. paused by the voice detector before words came
    assert act.on_end_of_turn(SimpleNamespace(new_transcript="Yes. Yes.")) is False
    await asyncio.sleep(0)
    assert act.committed == [] and dropped == ["Yes. Yes."]
    assert session.cleared == 1  # the words do not join the next sentence
    assert act.resumed == [0.0]  # carries on at once


async def test_real_words_still_stop_the_advisor() -> None:
    session = FakeSession()
    install_backchannel_guard(session)
    act = session._activity
    act._audio_recognition._current_transcript = "Yes. One."
    act._interrupt_by_audio_activity()
    assert act.paused == 1
    assert act.on_end_of_turn(SimpleNamespace(new_transcript="Yes. One.")) is True
    assert act.committed == ["Yes. One."]


async def test_yes_is_an_answer_when_the_advisor_is_silent() -> None:
    session = FakeSession()
    install_backchannel_guard(session)
    act = session._activity
    act._current_speech = FakeSpeech(talking=False)
    assert act.on_end_of_turn(SimpleNamespace(new_transcript="Yes.")) is True
    assert act.committed == ["Yes."]


def test_guard_skipped_when_livekit_changes() -> None:
    assert install_backchannel_guard(SimpleNamespace()) is False


# ------------------------------------------------------------------ the runtime


def runtime(gw: FakeGateway) -> CallRuntime:
    brain = CallBrain(start_info(), gw, GatewayFakeModel(gw), filler_after_s=0.05)

    async def hang_up(_leave_only: bool) -> None:
        return None

    return CallRuntime(brain, gw, text_mode=True, transferer=None, hang_up=hang_up, recorder=None)


def handle(id_: str, heard: str, interrupted: bool) -> Any:
    item = SimpleNamespace(role="assistant", text_content=heard)
    return SimpleNamespace(id=id_, interrupted=interrupted, chat_items=[item] if heard else [])


async def test_a_cut_off_reply_tells_the_gateway_what_was_missed() -> None:
    gw = FakeGateway()
    rt = runtime(gw)
    rt.track_reply(
        handle("s1", "", False), ["Great. ", "Our team will call you. ", "When are you free? "]
    )
    rt.reply_done(handle("s1", "Great. Our team will", True))
    await asyncio.sleep(0)
    assert rt.brain.unheard == "call you. When are you free?"
    assert gw.lines[-1]["speaker"] == "SYSTEM"
    assert 'Not heard: "call you. When are you free?"' in gw.lines[-1]["text"]

    # The next caller line carries it to the gateway, once.
    async for _ in rt.brain.turn("Yes, one o'clock"):
        pass
    assert gw.unheard[-1] == "call you. When are you free?"
    assert rt.brain.unheard is None


async def test_a_finished_reply_reports_nothing() -> None:
    gw = FakeGateway()
    rt = runtime(gw)
    rt.track_reply(handle("s2", "", False), ["When are you free? "])
    rt.reply_done(handle("s2", "When are you free?", False))
    await asyncio.sleep(0)
    assert rt.brain.unheard is None
    assert not any(line["speaker"] == "SYSTEM" for line in gw.lines)


async def test_yes_over_the_end_of_a_question_answers_it() -> None:
    gw = FakeGateway()
    rt = runtime(gw)
    replies: list[str] = []
    rt.session = SimpleNamespace(generate_reply=lambda user_input: replies.append(user_input))  # type: ignore[assignment]
    rt.track_reply(handle("s3", "", False), ["Is this a good time to talk? "])
    rt.reply_done(handle("s3", "Is this a good time to talk?", False))
    rt.backchannel_dropped("Yes. Yes.")
    rt.answer_with_dropped_words()
    assert replies == ["Yes. Yes."]

    # Not after a statement, and only once.
    rt.track_reply(handle("s4", "", False), ["Our team will call you. "])
    rt.reply_done(handle("s4", "Our team will call you.", False))
    rt.backchannel_dropped("Okay okay")
    rt.answer_with_dropped_words()
    rt.answer_with_dropped_words()
    assert replies == ["Yes. Yes."]


# ------------------------------------------------------------------ an abusive caller


async def test_abuse_ends_the_call_after_a_polite_goodbye() -> None:
    from eigen_voice.gateway import CallerResult

    from .test_call_screener import _ScreenerGateway

    gw = _ScreenerGateway(
        [
            CallerResult(
                seq=1,
                locale="en",
                action="END",
                reason="ABUSE",
                sayFirst=["Sorry for the trouble. Thank you, goodbye."],
                stopRecording=False,
                modelMessage="",
            )
        ]
    )
    brain = CallBrain(start_info(), gw, GatewayFakeModel(gw), filler_after_s=0.05)
    said = [s.text async for s in brain.turn("<abuse>")]
    assert said == ["Sorry for the trouble. Thank you, goodbye."]
    assert gw.model_calls == 0  # no model: nothing more is said
    assert brain.pending is not None
    assert (brain.pending.kind, brain.pending.status, brain.pending.reason) == (
        "end",
        "COMPLETED",
        "ABUSE",
    )
