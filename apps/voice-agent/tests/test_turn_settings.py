"""Turn-taking timing (docs/voice/experiments.md #33, #46)."""

import inspect

from eigen_voice import main
from eigen_voice.main import endpointing_delays


def test_answers_after_a_short_pause() -> None:
    # 0.9 s before every answer felt slow on the 10 Dec call; the turn model guards cut-offs.
    # An unsure turn waits at most 1.2 s: on 11 Dec a caller paused 1.4 s after "she is not
    # here", went on, and hung up before the advisor ever answered.
    # A sure turn waits 0.8 s: at 0.5 s 1 reply in 4 was cut off by a caller still talking
    # (11-14 Dec, owner 16 Dec).
    assert endpointing_delays("en") == (0.8, 1.2)
    assert endpointing_delays("hi") == (0.8, 1.2)
    low, high = endpointing_delays("ta")
    assert low == 0.8 and high <= 1.6


def test_no_speculative_replies() -> None:
    # Each speculative reply ran a real turn (caller line recorded, tools run) on 10 Dec.
    src = inspect.getsource(main.entrypoint)
    assert '"preemptive_generation": {"enabled": False}' in src


def test_stops_soon_when_the_caller_really_talks() -> None:
    # 13-14 Dec recordings: the advisor talked on for 2 s (often 6 s) after the caller began.
    # Half a second and two words stop it; "haan", "hmm" never do (backchannel guard).
    src = inspect.getsource(main.entrypoint)
    assert '"min_duration": 0.5' in src
    assert '"min_words": 2' in src


def test_fixed_wait_is_still_the_default() -> None:
    from eigen_voice.config import load_settings

    s = load_settings({})
    assert s.endpointing == "fixed" and s.interruption_mode == "auto"
    assert main.endpointing_options("en", s.endpointing) == {
        "mode": "fixed",
        "min_delay": 0.8,
        "max_delay": 1.2,
    }
    assert main.interruption_mode(s.interruption_mode) == {}


def test_dynamic_wait_learns_from_a_lower_floor_up_to_the_same_ceiling() -> None:
    # experiments.md #74: LiveKit only learns the wait upward, so it starts below 0.8 s.
    opts = main.endpointing_options("hi", "dynamic")
    assert opts["mode"] == "dynamic"
    assert opts["min_delay"] == 0.5 and opts["max_delay"] == 1.2
    assert main.endpointing_options("ta", "dynamic")["max_delay"] == endpointing_delays("ta")[1]


def test_typos_never_change_turn_taking() -> None:
    from eigen_voice.config import load_settings

    s = load_settings({"VOICE_ENDPOINTING": "dynamc", "VOICE_INTERRUPTION": "smart"})
    assert s.endpointing == "fixed" and s.interruption_mode == "auto"
    s = load_settings({"VOICE_ENDPOINTING": " Dynamic ", "VOICE_INTERRUPTION": "ADAPTIVE"})
    assert s.endpointing == "dynamic" and s.interruption_mode == "adaptive"
    assert main.interruption_mode("adaptive") == {"mode": "adaptive"}


def test_dynamic_wait_runs_in_livekit() -> None:
    # The options must build LiveKit's own dynamic endpointing object (no paid service).
    from livekit.agents.voice.endpointing import DynamicEndpointing, create_endpointing

    ep = create_endpointing(main.endpointing_options("en", "dynamic"))  # type: ignore[arg-type]
    assert isinstance(ep, DynamicEndpointing)
    assert ep.min_delay == 0.5 and ep.max_delay == 1.2
