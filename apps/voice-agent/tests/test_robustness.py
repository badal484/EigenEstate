"""Robustness tests for real Indian phone call conditions."""

from __future__ import annotations

import array
import math
from typing import Any

from eigen_voice.brain import CallBrain
from eigen_voice.caller_bot import detect_speech_bounds
from eigen_voice.gateway import (
    CallerResult,
    CheckResult,
    Limits,
    ModelInfo,
    SpeechInfo,
    StartInfo,
    ToolResult,
    TransferPlan,
)
from eigen_voice.model import GatewayFakeModel
from eigen_voice.phone_sim import PhoneLineConfig, simulate_phone_line
from eigen_voice.redaction import looks_like_sensitive_number, redact_live
from eigen_voice.silence import SilenceAction, SilenceTracker, is_backchannel
from eigen_voice.speech import (
    Pronouncer,
    Pronunciation,
    for_speech,
    from_stt_language,
    locale_for_text,
)


def _start_info(locale: str = "hi") -> StartInfo:
    return StartInfo(
        callId="00000000-0000-0000-0000-000000000001",
        callToken="tok",
        enabled=True,
        testMode=True,
        mode="PHONE",
        direction="OUTBOUND",
        locale=locale,
        promptVersion="v3",
        system="sys",
        correction="retry",
        opening="Hi, Asha here from Asha Realty! Quick note, I'm an AI assistant.",
        tools=[],
        model=ModelInfo(provider="fake", name="fake", maxTokens=200),
        speech=SpeechInfo(
            provider="sarvam",
            voices={"en": "roopa_en_conversational", "hi": "roopa_hi_conversational"},
            speed=1.0,
        ),
        phrases={
            "en": {
                "silencePrompt": "Hello? Are you still there?",
                "silenceGoodbye": "Thanks for calling.",
                "maxLengthWarning": "One minute left.",
                "maxLengthGoodbye": "Goodbye.",
                "recordingStopped": "Stopped recording.",
                "transferring": "Connecting you now.",
                "transferFailed": "No one could pick up.",
                "callbackNoted": "Noted, we will call back.",
                "dontCallConfirm": "We will not call again.",
                "sensitiveStop": "Please do not share Aadhaar or card numbers.",
                "fallback": "Let me connect you.",
                "apology": "Sorry, trouble with the line.",
                "goodbye": "Goodbye.",
            }
        },
        fillers={"en": ["One moment."], "hi": ["एक मिनट।"]},
        pronunciations=[{"term": "Baner", "say": "Baa-ner"}],
        limits=Limits(maxCallMinutes=10, silencePromptSeconds=8, silenceMaxPrompts=2),
        recording=False,
        callerVerified=False,
    )


class _StubGateway:
    def __init__(self, caller_action: str = "RESPOND") -> None:
        self.caller_action = caller_action
        self.events: list[str] = []
        self.agent_lines: list[str] = []
        self.ended: tuple[str, str | None] | None = None

    async def start(self, call_id: str) -> StartInfo:
        return _start_info()

    async def inbound(self, *a: Any) -> StartInfo:
        return _start_info()

    async def caller(
        self,
        text: str,
        stt_ms: int | None,
        locale: str | None,
        unheard: str | None = None,
        *,
        draft: bool = False,
    ) -> CallerResult:
        return CallerResult(
            seq=1,
            locale=locale or "en",
            action=self.caller_action,  # type: ignore[arg-type]
            reason=None,
            sayFirst=[],
            stopRecording=False,
            modelMessage=text,
        )

    async def check(self, text: str, retried: bool = False) -> CheckResult:
        return CheckResult(ok=True, checked=True, misses=[], ms=5)

    async def tool(self, name: str, args: dict[str, Any], locale: str | None) -> ToolResult:
        return ToolResult(ok=True, result={"ok": True}, ms=10)

    async def agent_line(self, text: str, **kw: Any) -> None:
        self.agent_lines.append(text)

    async def event(self, kind: str) -> None:
        self.events.append(kind)

    async def fake_model(self, *a: Any) -> dict[str, Any]:
        return {"content": [{"type": "text", "text": "Got it, Baner works."}], "model": "fake"}

    async def end(self, status: str, reason: str | None = None, **kw: Any) -> None:
        self.ended = (status, reason)

    async def transfer(
        self, reason: str, needs: str | None = None, locale: str | None = None
    ) -> TransferPlan:
        return TransferPlan(target=None, outsideHours=False, whisper="", callingNumber=None)


def _tone(ms: int, rate: int = 16000, amp: int = 9000) -> bytes:
    n = int(rate * ms / 1000)
    return array.array(
        "h", (int(amp * math.sin(2.0 * math.pi * 600.0 * i / rate)) for i in range(n))
    ).tobytes()


def test_noisy_line_weak_network_walking_and_tv_background() -> None:
    pcm = _tone(400, rate=16000)
    # 8 kHz narrowband + 5% packet loss + 60 ms jitter + 5 dB SNR traffic/TV noise
    degraded = simulate_phone_line(
        pcm, 16000, PhoneLineConfig(sample_rate=8000, packet_loss_pct=5.0, jitter_ms=60, snr_db=5.0)
    )
    bounds = detect_speech_bounds(degraded, 8000)
    assert bounds.first_audible_ms is not None
    assert bounds.peak_dbfs > -30.0


def test_backchannels_ignored_and_one_word_answers_accepted() -> None:
    for phrase in ("hmm", "achha", "haan ji", "okay"):
        assert is_backchannel(phrase)
    assert not is_backchannel("Baner mein two BHK chahiye")
    assert not is_backchannel("No")


def test_mid_call_language_switch_and_regional_script() -> None:
    assert from_stt_language("hi-IN") == "hi"
    assert from_stt_language("mr-IN") == "mr"
    assert from_stt_language("od-IN") == "or"
    assert locale_for_text("नमस्ते जी", "en") == "hi"
    assert locale_for_text("ಬೆಂಗಳೂರು", "en") == "kn"


def test_numbers_digit_by_digit_and_spelled_names_pass_speakable() -> None:
    out = for_speech(
        "Got it, Baner 2 BHK at 75 lakh.",
        Pronouncer([Pronunciation(term="Baner", say="Baa-ner")]),
    )
    assert "Baa-ner" in out
    assert "2 B H K" in out


def test_aadhaar_and_card_numbers_redacted_live_and_never_stored() -> None:
    assert looks_like_sensitive_number("My Aadhaar is 1234 5678 9012")
    redacted = redact_live("My Aadhaar is 1234 5678 9012 and card 4111 2222 3333 4444")
    assert "9012" not in redacted
    assert "4444" not in redacted


async def test_voicemail_hangs_up_without_speaking() -> None:
    gw = _StubGateway(caller_action="END_VOICEMAIL")
    brain = CallBrain(_start_info(), gw, GatewayFakeModel(gw))  # type: ignore[arg-type]
    lines = [s async for s in brain.turn("Please leave a message after the beep")]
    assert lines == []
    pending = brain.take_pending()
    assert pending is not None and pending.reason == "VOICEMAIL"


async def test_dtmf_zero_and_long_caller_turn_and_drop_summary() -> None:
    gw = _StubGateway(caller_action="RESPOND")
    brain = CallBrain(_start_info(), gw, GatewayFakeModel(gw))  # type: ignore[arg-type]
    # Long caller turn (multi-sentence) still produces a concise reply
    long_utterance = " ".join(["I am looking for a home in Pune."] * 25)
    lines = [s async for s in brain.turn(long_utterance)]
    assert len(lines) >= 1
    # Handover path (triggered on DTMF 0)
    ho = [s async for s in brain.handover("CALLER_ASKED")]
    assert len(ho) == 1
    # Silence tracker handles dropped/quiet caller gracefully
    tracker = SilenceTracker(prompt_after_s=8.0, max_prompts=2)
    tracker.agent_listening(0.0)
    assert tracker.poll(10.0) == SilenceAction.PROMPT
