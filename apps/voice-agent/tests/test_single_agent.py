"""Only one local voice agent at a time (10 Dec: an orphaned agent took half the test calls)."""

import os

from eigen_voice.main import already_running


def test_first_agent_takes_the_lock(tmp_path) -> None:
    lock = tmp_path / "agent.pid"
    assert already_running(lock, 12345) is None
    assert lock.read_text() == "12345"


def test_a_second_agent_is_refused_while_the_first_lives(tmp_path) -> None:
    lock = tmp_path / "agent.pid"
    lock.write_text(str(os.getpid()))  # this test process is alive
    assert already_running(lock, os.getpid() + 1) == os.getpid()


def test_a_dead_agents_lock_is_taken_over(tmp_path) -> None:
    lock = tmp_path / "agent.pid"
    lock.write_text("999999")  # no such process
    assert already_running(lock, 4321) is None
    assert lock.read_text() == "4321"
