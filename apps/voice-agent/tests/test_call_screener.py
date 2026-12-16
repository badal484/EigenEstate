from __future__ import annotations

import pytest

from eigen_voice.brain import CallBrain
from eigen_voice.config import load_settings
from eigen_voice.gateway import CallerResult
from eigen_voice.model import GatewayFakeModel
from tests.fakes import FakeGateway, start_info


class _ScreenerGateway(FakeGateway):
    def __init__(self, actions: list[CallerResult]) -> None:
        super().__init__()
        self._actions = list(actions)
        self.model_calls = 0

    async def caller(
        self,
        text: str,
        stt_final_ms: int | None = None,
        locale: str | None = None,
        unheard: str | None = None,
        *,
        draft: bool = False,
    ) -> CallerResult:
        self.caller_lines.append(text)
        return self._actions.pop(0)

    async def fake_model(self, system: str, messages: list[dict], tools: list[dict]) -> dict:  # type: ignore[override]
        self.model_calls += 1
        return await super().fake_model(system, messages, tools)


def test_screen_hold_s_config_clamped() -> None:
    assert load_settings({}).screen_hold_s == 60.0
    assert load_settings({"VOICE_SCREEN_HOLD_S": "5"}).screen_hold_s == 20.0
    assert load_settings({"VOICE_SCREEN_HOLD_S": "300"}).screen_hold_s == 120.0
    assert load_settings({"VOICE_SCREEN_HOLD_S": "45"}).screen_hold_s == 45.0


@pytest.mark.asyncio
async def test_brain_screener_intro_hold_then_person() -> None:
    gw = _ScreenerGateway(
        [
            CallerResult(
                seq=1,
                locale="en",
                action="SCREENED",
                reason="CALL_SCREENER",
                sayFirst=["Hi, this is Priya, an AI assistant from Eigen Estate. I'll hold."],
                stopRecording=False,
                modelMessage="",
            ),
            CallerResult(
                seq=2,
                locale="en",
                action="HOLD",
                reason=None,
                sayFirst=[],
                stopRecording=False,
                modelMessage="",
            ),
            CallerResult(
                seq=3,
                locale="en",
                action="SAY",
                reason=None,
                sayFirst=["Hello, am I speaking with Rahul?"],
                stopRecording=False,
                modelMessage="Hello?",
            ),
        ]
    )
    info = start_info()
    brain = CallBrain(info, gw, GatewayFakeModel(gw))

    t1 = [s async for s in brain.turn("Hi, record your name and reason for calling.")]
    assert [s.text for s in t1] == [
        "Hi, this is Priya, an AI assistant from Eigen Estate. I'll hold."
    ]
    assert brain.holding_for_person is True
    assert brain.take_pending() is None
    assert gw.model_calls == 0

    t2 = [s async for s in brain.turn("Please stay on the line.")]
    assert t2 == []
    assert brain.holding_for_person is True
    assert gw.model_calls == 0

    t3 = [s async for s in brain.turn("Hello?")]
    assert [s.text for s in t3] == ["Hello, am I speaking with Rahul?"]
    assert brain.holding_for_person is False
    assert brain.take_pending() is None
    assert gw.model_calls == 0


@pytest.mark.asyncio
async def test_brain_screener_unavailable_ends_with_no_message() -> None:
    gw = _ScreenerGateway(
        [
            CallerResult(
                seq=1,
                locale="en",
                action="END_VOICEMAIL",
                reason="CALL_SCREENER",
                sayFirst=[],
                stopRecording=False,
                modelMessage="",
            )
        ]
    )
    brain = CallBrain(start_info(), gw, GatewayFakeModel(gw))
    says = [s async for s in brain.turn("The person is not available.")]
    assert says == []
    pending = brain.take_pending()
    assert pending is not None
    assert (pending.kind, pending.status, pending.reason) == ("end", "NO_ANSWER", "CALL_SCREENER")


@pytest.mark.asyncio
async def test_brain_hold_expired_ends_with_call_screener() -> None:
    gw = _ScreenerGateway([])
    brain = CallBrain(start_info(), gw, GatewayFakeModel(gw))
    brain.holding_for_person = True
    await brain.hold_expired()
    assert brain.holding_for_person is False
    pending = brain.take_pending()
    assert pending is not None
    assert (pending.kind, pending.status, pending.reason) == ("end", "NO_ANSWER", "CALL_SCREENER")
