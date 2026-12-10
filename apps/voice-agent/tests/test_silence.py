from eigen_voice.silence import CallClock, LengthAction, SilenceAction, SilenceTracker


def test_gentle_prompt_after_six_seconds_then_goodbye_after_two_prompts() -> None:
    t = SilenceTracker(prompt_after_s=6, max_prompts=2)
    t.agent_listening(0)
    assert t.poll(5.9) is SilenceAction.NONE
    assert t.poll(6.0) is SilenceAction.PROMPT
    # The prompt is spoken, then the agent listens again.
    t.busy()
    t.agent_listening(8)
    assert t.poll(13) is SilenceAction.NONE
    assert t.poll(14) is SilenceAction.PROMPT
    t.busy()
    t.agent_listening(16)
    assert t.poll(22) is SilenceAction.END


def test_caller_speaking_resets_the_prompts() -> None:
    t = SilenceTracker(prompt_after_s=6, max_prompts=2)
    t.agent_listening(0)
    assert t.poll(6) is SilenceAction.PROMPT
    t.caller_spoke()
    t.agent_listening(10)
    assert t.poll(16) is SilenceAction.PROMPT
    assert t.prompts == 1


def test_no_silence_clock_while_someone_talks_or_the_agent_thinks() -> None:
    t = SilenceTracker(prompt_after_s=6, max_prompts=2)
    t.agent_listening(0)
    t.busy()
    assert t.poll(100) is SilenceAction.NONE


def test_call_length_warning_one_minute_before_and_end_at_the_limit() -> None:
    c = CallClock(started_at=0, max_minutes=15)
    assert c.poll(13 * 60) is LengthAction.NONE
    assert c.poll(14 * 60) is LengthAction.WARN
    assert c.poll(14 * 60 + 30) is LengthAction.NONE
    assert c.poll(15 * 60) is LengthAction.END
    assert c.poll(16 * 60) is LengthAction.NONE


def test_hold_mode_suppresses_still_there_and_ends_at_hold_limit() -> None:
    t = SilenceTracker(prompt_after_s=6, max_prompts=2, hold_s=60)
    t.start_hold(10.0)
    assert t.holding
    t.agent_listening(12.0)
    # No "still there?" prompts at 18s, 30s, or 69s
    assert t.poll(18.0) is SilenceAction.NONE
    assert t.poll(30.0) is SilenceAction.NONE
    t.caller_spoke()
    assert t.poll(69.9) is SilenceAction.NONE
    assert t.poll(70.0) is SilenceAction.HOLD_END
    assert not t.holding


def test_leaving_hold_mode_restores_normal_silence_prompts() -> None:
    t = SilenceTracker(prompt_after_s=6, max_prompts=2, hold_s=60)
    t.start_hold(0.0)
    assert t.poll(25.0) is SilenceAction.NONE
    t.end_hold()
    assert not t.holding
    t.agent_listening(30.0)
    assert t.poll(36.0) is SilenceAction.PROMPT


def test_call_clock_still_counts_during_hold() -> None:
    clock = CallClock(started_at=0.0, max_minutes=1)
    t = SilenceTracker(prompt_after_s=6, max_prompts=2, hold_s=120)
    t.start_hold(5.0)
    assert t.poll(60.0) is SilenceAction.NONE
    assert clock.poll(60.0) is LengthAction.END
