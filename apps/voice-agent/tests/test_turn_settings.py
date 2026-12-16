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
