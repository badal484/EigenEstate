"""Settings from the environment. Only the service token is a secret held by this worker."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    api_url: str
    service_token: str
    livekit_url: str
    livekit_api_key: str
    livekit_api_secret: str
    sip_outbound_trunk_id: str
    agent_name: str
    sarvam_api_key: str
    anthropic_api_key: str
    gemini_api_key: str = ""
    #: Plivo keys for Koyal text-to-speech (ADR 0069); calls also use them through LiveKit SIP.
    plivo_auth_id: str = ""
    plivo_auth_token: str = ""
    #: Seconds before a model request counts as timed out (filler, then one retry).
    model_timeout_s: float = 6.0
    #: The Gemini model for voice turns. Phone turns need a first word in well under a second;
    #: the chat model (ADVISOR_MODEL) can be slower. Empty keeps the chat model.
    voice_gemini_model: str = "gemini-3.5-flash-lite"
    #: Caller audio filter: off (default), noise or voices (eigen_voice/noise.py).
    noise_filter: str = "off"
    #: Outgoing calls: wait (at most 5 s) for the person's "hello" before greeting. Off by
    #: default: on 10 Dec the caller's "hello" never reached the agent and the wait only added
    #: 5 s of silence (docs/voice/experiments.md #28).
    wait_for_hello: bool = False
    #: Seconds to wait quietly for a real person after introducing to a call-screening assistant.
    screen_hold_s: float = 60.0
    #: Hear each caller line a second time to measure mishearing (ADR 0086). On by default; it
    #: adds one short batch speech-to-text request per caller line.
    hearing_check: bool = True
    #: Start the reply while the caller pauses and use it if their turn ends with the same
    #: words (owner, 16 Dec: "it should be instant, like a human"). VOICE_HEAD_START=off stops it.
    head_start: bool = True
    #: How long to wait after the caller stops: "fixed" (today) or "dynamic", which learns each
    #: caller's own pauses (VOICE_ENDPOINTING=dynamic; off by default, experiments.md #74).
    endpointing: str = "fixed"
    #: Barge-in detection: "auto" (LiveKit decides; plain voice activity on our self-hosted
    #: agent), "vad" or "adaptive" (LiveKit's model; needs LiveKit inference quota, #73).
    interruption_mode: str = "auto"

    @property
    def livekit_http_url(self) -> str:
        return self.livekit_url.replace("ws://", "http://").replace("wss://", "https://")


def _choice(raw: str, allowed: tuple[str, ...], default: str) -> str:
    """An allowed value, or the default for anything else (a typo never changes behaviour)."""
    v = raw.strip().lower()
    return v if v in allowed else default


def load_settings(env: dict[str, str] | None = None) -> Settings:
    e = dict(os.environ) if env is None else env
    return Settings(
        api_url=e.get("VOICE_API_URL", "http://localhost:4000/api/v1").rstrip("/"),
        service_token=e.get("ADVISOR_SERVICE_TOKEN", ""),
        livekit_url=e.get("LIVEKIT_URL", "ws://localhost:7880"),
        livekit_api_key=e.get("LIVEKIT_API_KEY", ""),
        livekit_api_secret=e.get("LIVEKIT_API_SECRET", ""),
        sip_outbound_trunk_id=e.get("LIVEKIT_SIP_OUTBOUND_TRUNK_ID", ""),
        agent_name=e.get("LIVEKIT_AGENT_NAME", "eigen-voice"),
        sarvam_api_key=e.get("SARVAM_API_KEY", ""),
        anthropic_api_key=e.get("ANTHROPIC_API_KEY", ""),
        gemini_api_key=e.get("GEMINI_API_KEY", ""),
        plivo_auth_id=e.get("PLIVO_AUTH_ID", ""),
        plivo_auth_token=e.get("PLIVO_AUTH_TOKEN", ""),
        model_timeout_s=float(e.get("VOICE_MODEL_TIMEOUT_S", "6")),
        voice_gemini_model=e.get("VOICE_GEMINI_MODEL", "gemini-3.5-flash-lite").strip(),
        noise_filter=e.get("VOICE_NOISE_FILTER", "off").strip(),
        wait_for_hello=e.get("VOICE_WAIT_FOR_HELLO", "").strip().lower() in ("1", "true", "yes"),
        screen_hold_s=max(20.0, min(120.0, float(e.get("VOICE_SCREEN_HOLD_S", "60")))),
        hearing_check=e.get("VOICE_HEARING_CHECK", "on").strip().lower()
        not in ("0", "off", "false", "no"),
        head_start=e.get("VOICE_HEAD_START", "on").strip().lower()
        not in ("0", "off", "false", "no"),
        endpointing=_choice(e.get("VOICE_ENDPOINTING", ""), ("fixed", "dynamic"), "fixed"),
        interruption_mode=_choice(
            e.get("VOICE_INTERRUPTION", ""), ("auto", "vad", "adaptive"), "auto"
        ),
    )
