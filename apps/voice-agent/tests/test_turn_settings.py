"""Turn-taking timing (docs/voice/experiments.md #33)."""

import inspect

from eigen_voice import main
from eigen_voice.main import endpointing_delays


def test_answers_after_a_short_pause() -> None:
    # 0.9 s before every answer felt slow on the 10 Dec call; the turn model guards cut-offs.
    assert endpointing_delays("en") == (0.5, 2.0)
    assert endpointing_delays("hi") == (0.5, 2.0)
    low, high = endpointing_delays("ta")
    assert 0.5 < low <= 0.8 and high <= 2.5


def test_no_speculative_replies() -> None:
    # Each speculative reply ran a real turn (caller line recorded, tools run) on 10 Dec.
    src = inspect.getsource(main.entrypoint)
    assert '"preemptive_generation": {"enabled": False}' in src
