"""The caller spoke but no words came through (10 Dec call 9b83c0c9: four short "Hello?"s that
the live speech-to-text never returned; the advisor waited in silence and the caller hung up)."""

from __future__ import annotations

from types import SimpleNamespace

from eigen_voice.agent import CallRuntime
from eigen_voice.brain import CallBrain
from eigen_voice.model import GatewayFakeModel
from eigen_voice.silence import NotHeardTracker, last_sentence

from .fakes import FakeGateway, load_phrases, start_info

# ------------------------------------------------------------------ the tracker


def test_a_hello_with_no_words_is_answered_after_the_wait() -> None:
    t = NotHeardTracker(wait_s=1.5, min_speech_s=0.3)
    t.speech_started(10.0)
    t.speech_ended(10.6)
    assert t.poll(11.0, agent_listening=True) == 0  # still waiting for the words
    assert t.poll(12.1, agent_listening=True) == 1
    assert t.poll(13.0, agent_listening=True) == 0  # once per wordless turn


def test_second_then_quiet_and_words_reset_the_count() -> None:
    t = NotHeardTracker(wait_s=1.5, min_speech_s=0.3)
    for i, want in enumerate([1, 2, 0]):
        start = 10.0 + i * 5
        t.speech_started(start)
        t.speech_ended(start + 0.6)
        assert t.poll(start + 2.2, agent_listening=True) == want
    # Real words: the next wordless turn is the "first" again.
    t.speech_started(30.0)
    t.words_heard()
    t.speech_ended(31.0)
    assert t.poll(33.0, agent_listening=True) == 0
    t.speech_started(40.0)
    t.speech_ended(40.6)
    assert t.poll(42.2, agent_listening=True) == 1


def test_words_that_arrive_after_the_speech_ends_count() -> None:
    t = NotHeardTracker(wait_s=1.5)
    t.speech_started(10.0)
    t.speech_ended(10.6)
    t.words_heard()  # the final transcript came 0.8 s later
    assert t.poll(12.5, agent_listening=True) == 0


def test_short_sounds_talking_over_the_advisor_and_a_busy_advisor_do_not_count() -> None:
    t = NotHeardTracker(wait_s=1.5, min_speech_s=0.3)
    t.speech_started(10.0)
    t.speech_ended(10.1)  # a click on the line
    assert t.poll(12.0, agent_listening=True) == 0
    t.speech_started(20.0)
    t.speech_ended(20.8, counts=False)  # over the advisor's own speech
    assert t.poll(23.0, agent_listening=True) == 0
    t.speech_started(30.0)
    t.speech_ended(30.8)
    assert t.poll(32.5, agent_listening=False) == 0  # the advisor is already answering
    assert t.streak == 0


def test_speaking_again_restarts_the_wait() -> None:
    t = NotHeardTracker(wait_s=1.5)
    t.speech_started(10.0)
    t.speech_ended(10.6)
    t.speech_started(11.5)  # "Hello? ... hello?" still going
    assert t.poll(12.2, agent_listening=True) == 0
    t.speech_ended(12.0)
    assert t.poll(13.6, agent_listening=True) == 1


def test_last_sentence() -> None:
    assert last_sentence("Hi Rajshree ji, Ram this side. Is this a good time to talk?") == (
        "Is this a good time to talk?"
    )
    assert last_sentence("नमस्ते। क्या अभी बात करने का सही समय है?") == "क्या अभी बात करने का सही समय है?"
    assert last_sentence("Hello, am I speaking with Rajshree ji?") == (
        "Hello, am I speaking with Rajshree ji?"
    )
    assert last_sentence("") == ""


# ------------------------------------------------------------------ what the advisor says


def runtime(gw: FakeGateway) -> CallRuntime:
    phrases = load_phrases()
    phrases["en"] = {
        **phrases["en"],
        "notHeard": "Yes, I'm here.",
        "notHeardAgain": "Sorry, your voice isn't coming through clearly. Please say that again.",
    }
    brain = CallBrain(start_info(phrases=phrases), gw, GatewayFakeModel(gw), filler_after_s=0.05)

    async def hang_up(_leave_only: bool) -> None:
        return None

    return CallRuntime(brain, gw, text_mode=True, transferer=None, hang_up=hang_up, recorder=None)


async def test_first_says_it_is_here_and_repeats_the_question_then_asks_again() -> None:
    gw = FakeGateway()
    rt = runtime(gw)
    first = await rt.brain.not_heard(1, last_sentence("Hi. Is this a good time to talk?"))
    assert first.text == "Yes, I'm here. Is this a good time to talk?"
    second = await rt.brain.not_heard(2)
    assert second.text.startswith("Sorry, your voice isn't coming through clearly.")
    assert gw.events == ["NOT_HEARD", "NOT_HEARD"]
    # Both lines are written to the call's transcript like every other spoken line.
    spoken = [line["text"] for line in gw.lines]
    assert [t for t in spoken if "here" in t or "clearly" in t] == [
        first.text,
        second.text,
    ]


async def test_older_prompt_versions_without_the_phrases_say_nothing_extra() -> None:
    gw = FakeGateway()
    brain = CallBrain(start_info(), gw, GatewayFakeModel(gw), filler_after_s=0.05)
    assert (await brain.not_heard(2)).text == ""
    assert (await brain.not_heard(1, "Is this a good time?")).text == "Is this a good time?"


def test_answers_only_while_waiting_for_the_caller_after_the_opening() -> None:
    gw = FakeGateway()
    rt = runtime(gw)
    rt.session = SimpleNamespace(agent_state="listening", user_state="listening")  # type: ignore[assignment]
    assert not rt.can_answer_not_heard()  # not greeted yet
    rt.greeted_at = 1.0
    assert rt.can_answer_not_heard()
    rt.session = SimpleNamespace(agent_state="speaking", user_state="listening")  # type: ignore[assignment]
    assert not rt.can_answer_not_heard()
    rt.session = SimpleNamespace(agent_state="listening", user_state="speaking")  # type: ignore[assignment]
    assert not rt.can_answer_not_heard()
    rt.session = SimpleNamespace(agent_state="listening", user_state="listening")  # type: ignore[assignment]
    rt.brain.closing_wait = True
    assert not rt.can_answer_not_heard()
