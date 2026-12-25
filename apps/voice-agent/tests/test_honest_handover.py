"""Honest handovers (prompt v26+, ADR 0098). Owner, 25 Dec call: "connect me with your founder"
got "I'm connecting you to a team member", two transfers ran at once, "no one could pick up" was
said twice and "I don't want team members, I want the founder" ended the call as "no call back"."""

from __future__ import annotations

from typing import Any

from eigen_voice.brain import CallBrain, Say
from eigen_voice.gateway import TransferFailure, TransferPlan
from eigen_voice.model import GatewayFakeModel
from eigen_voice.transfer import failure_of

from .fakes import FakeGateway, load_phrases, start_info

PHRASES = load_phrases()
HANDOFF = {"type": "tool_use", "id": "h", "name": "handoff_to_human", "input": {}}


def make(gw: FakeGateway, *, honest: bool = True) -> CallBrain:
    return CallBrain(
        start_info(mode="PHONE", testMode=False, direction="INBOUND", honestHandover=honest),
        gw,
        GatewayFakeModel(gw),
        model_timeout_s=0.3,
        filler_after_s=0.05,
        can_dial=True,
    )


async def said(brain: CallBrain, text: str) -> list[Say]:
    return [s async for s in brain.turn(text, stt_final_ms=120)]


def texts(messages: list[dict[str, Any]]) -> str:
    return " ".join(
        b.get("text", "") for m in messages for b in m.get("content", []) if isinstance(b, dict)
    )


async def test_the_model_says_whom_it_connects_and_no_fixed_line_follows() -> None:
    words = "Sure, I'll connect you to Ravi from our team."
    gw = FakeGateway(
        honest=True, model_script=[{"content": [{"type": "text", "text": words}, HANDOFF]}]
    )
    brain = make(gw)
    out = await said(brain, "Can you connect me with someone")
    assert [s.text for s in out] == [words]
    assert PHRASES["en"]["transferring"] not in [s.text for s in out]
    pending = brain.take_pending()
    assert pending and pending.kind == "transfer"


async def test_without_words_the_line_names_the_person_never_a_team_member() -> None:
    gw = FakeGateway(honest=True, model_script=[{"content": [HANDOFF]}])
    brain = make(gw)
    out = await said(brain, "Connect me please")
    assert [s.text for s in out] == ["Sure, I'm connecting you to Ravi from our team now."]


async def test_after_a_failed_transfer_the_model_reads_the_next_words() -> None:
    answer = "Our founder can't join this call, but I can ask him to call you. When are you free?"
    gw = FakeGateway(
        honest=True,
        model_script=[{"content": [HANDOFF]}, {"content": [{"type": "text", "text": answer}]}],
    )
    brain = make(gw)
    await said(brain, "Connect me please")
    assert brain.take_pending()
    back = [s async for s in brain.transfer_finished(False, "CUSTOMER_ASKED", "LINE_ERROR")]
    assert back[0].text.startswith("Sorry, I couldn't get through to Ravi")
    assert gw.transfer_failures == ["LINE_ERROR"]
    # "I don't want team members, I want the founder" is the model's to answer, not a goodbye.
    out = await said(brain, "I don't want team members, I want the founder")
    assert gw.callbacks == []
    assert " ".join(s.text for s in out) == answer
    assert brain.pending is None or brain.pending.kind != "end"
    # The model knows what the caller heard.
    assert "couldn't get through to Ravi" in texts(gw.model_requests[-1]["messages"])


async def test_one_transfer_per_call() -> None:
    gw = FakeGateway(honest=True, model_script=[{"content": [HANDOFF]}, {"content": [HANDOFF]}])
    brain = make(gw)
    await said(brain, "Connect me please")
    assert brain.take_pending()
    # Still ringing (25 Dec: the caller spoke again and a second transfer started).
    out = await said(brain, "I want to talk with the team member")
    assert brain.take_pending() is None
    assert PHRASES["en"]["transferring"] not in [s.text for s in out]


async def test_a_caller_who_leaves_after_a_failed_transfer_still_gets_a_call_back() -> None:
    gw = FakeGateway(honest=True, model_script=[{"content": [HANDOFF]}])
    brain = make(gw)
    await said(brain, "Connect me please")
    brain.take_pending()
    [_ async for _ in brain.transfer_finished(False, "CUSTOMER_ASKED")]
    await brain.finish("COMPLETED")
    assert gw.callbacks == [(None, "CUSTOMER_ASKED")]


async def test_earlier_prompt_versions_keep_the_fixed_lines() -> None:
    gw = FakeGateway(model_script=[{"content": [HANDOFF]}])
    brain = make(gw, honest=False)
    out = await said(brain, "Connect me please")
    assert [s.text for s in out] == [PHRASES["en"]["transferring"]]


class _SipError(Exception):
    def __init__(self, sip: str, message: str) -> None:
        self.code = "unavailable"
        self.status = 503
        self.message = message
        self.metadata = {"sip_status_code": sip, "sip_status": "x"}


def test_why_a_transfer_failed_is_logged_without_numbers() -> None:
    kind, detail = failure_of(_SipError("503", "call to +91 99999 00001 failed"))
    assert kind == "LINE_ERROR"
    assert "sip=503" in detail and "99999" not in detail and "[number]" in detail
    assert failure_of(_SipError("486", "busy"))[0] == "BUSY"
    assert failure_of(_SipError("603", "declined"))[0] == "BUSY"
    assert failure_of(_SipError("480", "unavailable"))[0] == "NO_ANSWER"
    assert failure_of(TimeoutError())[0] == "NO_ANSWER"
    assert failure_of(RuntimeError("trunk"))[0] == "LINE_ERROR"


async def test_no_are_you_still_there_while_the_team_member_rings() -> None:
    # Owner, 25 Dec 12:01: "Hello? Are you still there?" twice while Radhe's phone rang.
    from eigen_voice.agent import CallRuntime
    from eigen_voice.brain import Pending

    seen: list[bool] = []

    class Ringing:
        last_failure: TransferFailure = "NO_ANSWER"

        async def run(self, plan: TransferPlan) -> bool:
            seen.append(rt.transfer_ringing)
            return False

    gw = FakeGateway(honest=True)
    brain = make(gw)

    async def hang_up(leave_only: bool) -> None:
        return None

    rt = CallRuntime(
        brain, gw, text_mode=True, transferer=Ringing(), hang_up=hang_up, recorder=None
    )
    plan = await gw.transfer("CUSTOMER_ASKED", None, "en")
    brain.pending = Pending("transfer", reason="CUSTOMER_ASKED", plan=plan)
    rt.speak = _no_speech  # type: ignore[method-assign]
    await rt.on_agent_listening()
    assert seen == [True] and rt.transfer_ringing is False


async def _no_speech(*_a: Any, **_k: Any) -> None:
    return None


async def test_it_says_its_ringing_once_in_a_quiet_moment(monkeypatch: Any) -> None:
    # A receptionist says "it's ringing, just a moment" instead of leaving the caller in silence.
    import asyncio

    from eigen_voice import agent as agent_mod
    from eigen_voice.agent import CallRuntime
    from eigen_voice.brain import Pending

    monkeypatch.setattr(agent_mod, "RINGING_NOTE_S", 0.05)
    monkeypatch.setattr(agent_mod, "RINGING_QUIET_S", 0.0)
    spoken: list[str] = []

    class Ringing:
        last_failure: TransferFailure = "NO_ANSWER"

        async def run(self, plan: TransferPlan) -> bool:
            await asyncio.sleep(1.2)
            return False

    gw = FakeGateway(honest=True)
    brain = make(gw)
    brain.start.phrases["en"]["transferRinging"] = "It's ringing, just a moment please."

    async def hang_up(leave_only: bool) -> None:
        return None

    async def speak(says: Any, interruptible: bool = True) -> None:
        items = says if isinstance(says, list) else [s async for s in says]
        spoken.extend(s.text for s in items)

    rt = CallRuntime(
        brain, gw, text_mode=True, transferer=Ringing(), hang_up=hang_up, recorder=None
    )
    rt.speak = speak  # type: ignore[method-assign]
    rt.silence.agent_listening(0.0)
    plan = await gw.transfer("CUSTOMER_ASKED", None, "en")
    brain.pending = Pending("transfer", reason="CUSTOMER_ASKED", plan=plan)
    await rt.on_agent_listening()
    assert spoken.count("It's ringing, just a moment please.") == 1
    assert spoken[-1].startswith("Sorry, I couldn't get through to Ravi")
