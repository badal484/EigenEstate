"""Never silent for the rest of the call (owner, 11 Dec: "sometimes it makes the whole AI
silent in whole duration"). The silence prompts only run while the advisor listens; a reply
stuck "thinking" or a caller turn held open by line noise used to leave the call silent."""

from __future__ import annotations

from typing import Any

from eigen_voice.agent import CallRuntime
from eigen_voice.brain import CallBrain
from eigen_voice.model import GatewayFakeModel
from eigen_voice.silence import StuckAction, StuckWatch

from .fakes import FakeGateway, load_phrases, start_info

# ------------------------------------------------------------------ the watch


def test_thinking_too_long_fires_once_per_stretch() -> None:
    w = StuckWatch(thinking_s=14.0)
    w.agent("thinking", 10.0)
    assert w.poll(23.9) is StuckAction.NONE
    assert w.poll(24.0) is StuckAction.THINKING
    assert w.poll(25.0) is StuckAction.NONE  # not again right away
    w.agent("speaking", 26.0)
    assert w.poll(60.0) is StuckAction.NONE


def test_a_normal_reply_never_fires() -> None:
    w = StuckWatch(thinking_s=14.0)
    for t in range(10):
        w.agent("thinking", t * 10.0)
        w.agent("speaking", t * 10.0 + 2.0)
        w.agent("listening", t * 10.0 + 6.0)
        assert w.poll(t * 10.0 + 9.0) is StuckAction.NONE


def test_a_caller_still_saying_words_is_never_cut_off() -> None:
    w = StuckWatch(caller_s=10.0, words_quiet_s=2.5)
    w.caller("speaking", 0.0)
    for t in range(1, 30):
        w.words(float(t))  # a long answer, words keep coming
        assert w.poll(float(t) + 0.5) is StuckAction.NONE


def test_noise_holding_the_turn_after_words_fires() -> None:
    w = StuckWatch(caller_s=10.0, words_quiet_s=2.5)
    w.caller("speaking", 0.0)
    w.words(3.0)  # "2 BHK in Whitefield", then only line noise
    assert w.poll(9.9) is StuckAction.NONE
    assert w.words_this_turn()
    assert w.poll(10.0) is StuckAction.CALLER_HELD
    assert w.poll(11.0) is StuckAction.NONE


def test_noise_with_no_words_at_all_fires() -> None:
    w = StuckWatch(caller_s=10.0, words_quiet_s=2.5)
    w.words(1.0)  # words from an earlier turn do not count
    w.caller("speaking", 5.0)
    assert not w.words_this_turn()
    assert w.poll(15.0) is StuckAction.CALLER_NO_WORDS


def test_the_caller_stopping_resets_the_watch() -> None:
    w = StuckWatch(caller_s=10.0)
    w.caller("speaking", 0.0)
    w.caller("listening", 4.0)
    w.caller("speaking", 8.0)
    assert w.poll(15.0) is StuckAction.NONE
    assert w.poll(18.0) is StuckAction.CALLER_NO_WORDS


# ------------------------------------------------------------------ what the advisor does


class FakeSession:
    def __init__(self) -> None:
        self.agent_state = "thinking"
        self.user_state = "listening"
        self.said: list[str] = []
        self.interrupts = 0
        self.commits = 0
        self.clears = 0

    def interrupt(self) -> None:
        self.interrupts += 1

    def say(self, text: str, **_: Any) -> None:
        self.said.append(text)

    def commit_user_turn(self, **_: Any) -> None:
        self.commits += 1

    def clear_user_turn(self) -> None:
        self.clears += 1


def runtime(gw: FakeGateway) -> tuple[CallRuntime, FakeSession]:
    phrases = load_phrases()
    phrases["en"] = {
        **phrases["en"],
        "notHeardAgain": "Sorry, your voice isn't coming through clearly. Please say that again.",
    }
    brain = CallBrain(start_info(phrases=phrases), gw, GatewayFakeModel(gw), filler_after_s=0.05)

    async def hang_up(_leave_only: bool) -> None:
        return None

    rt = CallRuntime(brain, gw, text_mode=False, transferer=None, hang_up=hang_up, recorder=None)
    session = FakeSession()
    rt.session = session  # type: ignore[assignment]
    return rt, session


async def test_stuck_thinking_drops_the_reply_and_asks_again() -> None:
    gw = FakeGateway()
    rt, session = runtime(gw)
    rt.stuck.agent("thinking", 0.0)
    assert await rt.unstick(20.0)
    assert session.interrupts == 1
    assert session.said == [
        "Sorry, your voice isn't coming through clearly. Please say that again."
    ]
    assert "NOT_HEARD" in gw.events


async def test_held_turn_with_words_is_answered() -> None:
    gw = FakeGateway()
    rt, session = runtime(gw)
    rt.stuck.caller("speaking", 0.0)
    rt.stuck.words(2.0)
    assert await rt.unstick(12.0)
    assert session.commits == 1
    assert session.said == []


async def test_held_turn_without_words_asks_to_repeat() -> None:
    gw = FakeGateway()
    rt, session = runtime(gw)
    rt.stuck.caller("speaking", 0.0)
    assert await rt.unstick(12.0)
    assert session.clears == 1
    assert session.said[0].startswith("Sorry, your voice isn't coming through")


async def test_waiting_for_a_person_on_purpose_is_left_alone() -> None:
    gw = FakeGateway()
    rt, session = runtime(gw)
    rt.silence.start_hold(0.0)  # call screener: silence is expected
    rt.stuck.agent("thinking", 0.0)
    assert not await rt.unstick(20.0)
    assert session.said == []
