"""Client for the voice gateway in the API (/api/v1/internal/voice/...).

Every request carries the service token (which service is calling). Every request about a call
also carries that call's own token, which the API issues at call start and which only works for
that company and that call. Nothing else crosses from the API to this worker: no database, no
company provider keys, no masked customer values.
"""

from __future__ import annotations

import secrets
from typing import Any, Literal, Protocol

import httpx
from pydantic import BaseModel, Field

Action = Literal[
    "RESPOND",
    "SAY",
    "HOLD",
    "SCREENED",
    "HANDOVER",
    "END_DONT_CALL",
    "END_VOICEMAIL",
    "END",  # say sayFirst, then hang up (an abusive caller)
]
Grounding = Literal["NOT_NEEDED", "PASSED", "PASSED_ON_RETRY", "FAILED"]
EventKind = Literal[
    "STT_FAILED",
    "TTS_FAILED",
    "MODEL_TIMEOUT",
    "MODEL_FAILED",
    "SILENCE_PROMPT",
    "SILENCE_END",
    "MAX_LENGTH_WARNING",
    "MAX_LENGTH_END",
    "KEYPAD_0",
    "SENSITIVE_INTERRUPTED",
    "NOT_HEARD",
    "CALLER_HUNG_UP",
    "ADVISOR_ENDED",
]
EndStatus = Literal["COMPLETED", "NO_ANSWER", "BUSY", "FAILED", "TRANSFERRED"]


class ToolSpec(BaseModel):
    name: str
    description: str
    inputSchema: dict[str, Any]


class ModelInfo(BaseModel):
    provider: Literal["anthropic", "gemini", "fake"]
    name: str
    maxTokens: int


class SpeechInfo(BaseModel):
    provider: Literal["sarvam", "fake"]
    voices: dict[str, str]
    speed: float = 1.0


class Limits(BaseModel):
    maxCallMinutes: int
    silencePromptSeconds: int
    silenceMaxPrompts: int


class StartInfo(BaseModel):
    """Everything the agent needs for one call, from the API (never from room metadata)."""

    callId: str
    callToken: str
    enabled: bool
    testMode: bool
    mode: Literal["PHONE", "BROWSER_AUDIO", "BROWSER_TEXT"]
    direction: Literal["INBOUND", "OUTBOUND", "BROWSER"]
    locale: str
    promptVersion: str
    system: str
    correction: str
    opening: str
    tools: list[ToolSpec]
    model: ModelInfo
    speech: SpeechInfo
    phrases: dict[str, dict[str, str]]
    #: Lines with no customer details whose audio may be kept and replayed (gateway decides).
    cacheable: list[str] = []
    fillers: dict[str, list[str]]
    pronunciations: list[dict[str, str]]
    limits: Limits
    recording: bool
    callerVerified: bool
    #: v26+: speak the gateway's named transfer lines; after a failed transfer the model reads
    #: the caller's next words, never a fixed callback step (ADR 0098).
    honestHandover: bool = False

    def phrase(self, key: str, locale: str) -> str:
        return self.phrases.get(locale, {}).get(key) or self.phrases.get("en", {}).get(key, "")


class CallerResult(BaseModel):
    seq: int
    locale: str
    action: Action
    reason: str | None
    sayFirst: list[str]
    stopRecording: bool
    modelMessage: str


class HandoverInfo(BaseModel):
    reason: str
    summary: str | None = None
    needs: str | None = None


class ToolResult(BaseModel):
    ok: bool
    result: Any = None
    errorCode: str | None = None
    handover: HandoverInfo | None = None
    ms: int = 0


class CheckMiss(BaseModel):
    kind: str
    text: str


class CheckResult(BaseModel):
    ok: bool
    checked: int
    misses: list[CheckMiss] = Field(default_factory=list)
    #: A goodbye as the turn's last sentence: NOW ends the call once it is spoken (the caller
    #: said they were done); WAIT listens a few seconds first and hangs up only on silence.
    closing: Literal["NOW", "WAIT"] | None = None
    ms: float


class TransferTarget(BaseModel):
    name: str
    phone: str


#: Why a transfer failed: it rang out or was busy, or the line refused it.
TransferFailure = Literal["BUSY", "NO_ANSWER", "LINE_ERROR"]


class TransferPlan(BaseModel):
    target: TransferTarget | None
    outsideHours: bool
    whisper: str
    callingNumber: str | None
    #: v26+: the line to say, naming the person ("connecting you to Radhe").
    say: str | None = None


class Metrics(BaseModel):
    endOfSpeechMs: int | None = None
    turnDecisionMs: int | None = None
    sttFinalMs: int | None = None
    llmFirstTokenMs: int | None = None
    groundingMs: int | None = None
    ttsFirstAudioMs: int | None = None
    networkMs: int | None = None
    callerSideMs: int | None = None
    totalMs: int | None = None


class Usage(BaseModel):
    model: str
    inputTokens: int
    outputTokens: int
    # Of inputTokens, read from the model's prompt cache (cheaper).
    cachedInputTokens: int = 0


class GatewayError(RuntimeError):
    def __init__(self, path: str, status: int) -> None:
        super().__init__(f"voice gateway {path} answered {status}")
        self.status = status


class Gateway(Protocol):
    """What the agent may ask the API. Tests use an in-memory fake with the same shape."""

    async def inbound(
        self, room: str, dialled: str, caller: str | None, provider_call_id: str | None
    ) -> StartInfo: ...
    async def start(self, call_id: str) -> StartInfo: ...
    async def caller(
        self,
        text: str,
        stt_final_ms: int | None,
        locale: str | None,
        unheard: str | None = None,
        *,
        draft: bool = False,
    ) -> CallerResult: ...
    async def tool(self, name: str, tool_input: dict[str, Any], locale: str) -> ToolResult: ...
    async def check(self, text: str, retried: bool = False) -> CheckResult: ...
    async def agent_line(
        self,
        text: str,
        *,
        locale: str | None,
        grounding: Grounding = "NOT_NEEDED",
        misses: list[str] | None = None,
        metrics: Metrics | None = None,
        usage: Usage | None = None,
        speaker: Literal["AGENT", "SYSTEM"] = "AGENT",
        interrupted: bool = False,
    ) -> None: ...
    async def transfer(self, reason: str, needs: str | None, locale: str) -> TransferPlan: ...
    async def transfer_result(
        self, answered: bool, failure: TransferFailure = "NO_ANSWER", locale: str = "en"
    ) -> str | None:
        """Records the result; v26+ returns the line to say after a failed transfer."""
        ...

    async def callback(self, preferred_time: str | None, reason: str) -> bool:
        """Records the call back; False when the caller declined one."""
        ...

    async def event(self, kind: EventKind) -> None: ...
    async def hearing(self, seq: int, words: int, edits: int) -> None:
        """How well caller line `seq` was heard (ADR 0086): counts only, never words."""
        ...

    async def recording(self, wav: bytes) -> None: ...
    async def end(
        self,
        status: EndStatus = "COMPLETED",
        reason: str | None = None,
        stt_seconds: float = 0.0,
        tts_characters: int = 0,
        speech_provider: Literal["sarvam", "fake"] = "fake",
    ) -> None: ...
    async def fake_model(
        self, system: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> dict[str, Any]: ...


class HttpGateway:
    """The real client. Bind it to a call with `bind(start)` once the call token is known."""

    def __init__(
        self,
        api_url: str,
        service_token: str,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._base = f"{api_url.rstrip('/')}/internal/voice"
        self._service_token = service_token
        self._client = client or httpx.AsyncClient(timeout=httpx.Timeout(15.0, connect=3.0))
        self._call_id: str | None = None
        self._call_token: str | None = None
        self._trace_id: str = secrets.token_hex(16)

    def bind(self, start: StartInfo) -> None:
        self._call_id = start.callId
        self._call_token = start.callToken

    async def aclose(self) -> None:
        await self._client.aclose()

    def _headers(self, with_call: bool) -> dict[str, str]:
        span_id = secrets.token_hex(8)
        h = {
            "x-advisor-service-token": self._service_token,
            "x-trace-id": self._trace_id,
            "traceparent": f"00-{self._trace_id}-{span_id}-01",
        }
        if with_call:
            if not self._call_token:
                raise RuntimeError("gateway is not bound to a call yet")
            h["x-call-token"] = self._call_token
        return h

    async def _post(
        self,
        path: str,
        body: Any = None,
        *,
        with_call: bool = True,
        content: bytes | None = None,
        content_type: str | None = None,
    ) -> Any:
        headers = self._headers(with_call)
        if content is not None:
            headers["content-type"] = content_type or "application/octet-stream"
            res = await self._client.post(self._base + path, content=content, headers=headers)
        else:
            res = await self._client.post(self._base + path, json=body or {}, headers=headers)
        if res.status_code >= 400:
            raise GatewayError(path, res.status_code)
        return res.json()

    def _call(self, suffix: str) -> str:
        if not self._call_id:
            raise RuntimeError("gateway is not bound to a call yet")
        return f"/calls/{self._call_id}{suffix}"

    async def inbound(
        self, room: str, dialled: str, caller: str | None, provider_call_id: str | None
    ) -> StartInfo:
        data = await self._post(
            "/calls/inbound",
            {
                "roomName": room,
                "dialledNumber": dialled,
                "callerNumber": caller,
                "providerCallId": provider_call_id,
            },
            with_call=False,
        )
        start = StartInfo.model_validate(data)
        self.bind(start)
        return start

    async def start(self, call_id: str) -> StartInfo:
        start = StartInfo.model_validate(
            await self._post(f"/calls/{call_id}/start", {}, with_call=False)
        )
        self.bind(start)
        return start

    async def caller(
        self,
        text: str,
        stt_final_ms: int | None,
        locale: str | None,
        unheard: str | None = None,
        barge_in: bool = False,
        *,
        draft: bool = False,
    ) -> CallerResult:
        return CallerResult.model_validate(
            await self._post(
                self._call("/caller"),
                {
                    "text": text[:2000],
                    "sttFinalMs": stt_final_ms,
                    "locale": locale,
                    "bargeIn": barge_in,
                    "unheard": unheard[:2000] if unheard else None,
                    "draft": draft,
                },
            )
        )

    async def tool(self, name: str, tool_input: dict[str, Any], locale: str) -> ToolResult:
        return ToolResult.model_validate(
            await self._post(self._call(f"/tools/{name}"), {"input": tool_input, "locale": locale})
        )

    async def check(self, text: str, retried: bool = False) -> CheckResult:
        return CheckResult.model_validate(
            await self._post(self._call("/check"), {"text": text[:2000], "retried": retried})
        )

    async def agent_line(
        self,
        text: str,
        *,
        locale: str | None,
        grounding: Grounding = "NOT_NEEDED",
        misses: list[str] | None = None,
        metrics: Metrics | None = None,
        usage: Usage | None = None,
        speaker: Literal["AGENT", "SYSTEM"] = "AGENT",
        interrupted: bool = False,
    ) -> None:
        await self._post(
            self._call("/agent"),
            {
                "text": text[:4000],
                "locale": locale,
                "grounding": grounding,
                "misses": [m[:200] for m in (misses or [])][:20],
                "interrupted": interrupted,
                "metrics": (metrics or Metrics()).model_dump(),
                "usage": usage.model_dump() if usage else None,
                "speaker": speaker,
            },
        )

    async def transfer(self, reason: str, needs: str | None, locale: str) -> TransferPlan:
        return TransferPlan.model_validate(
            await self._post(
                self._call("/transfer"),
                {"reason": reason[:40], "needs": needs, "locale": locale},
            )
        )

    async def transfer_result(
        self, answered: bool, failure: TransferFailure = "NO_ANSWER", locale: str = "en"
    ) -> str | None:
        out = await self._post(
            self._call("/transfer/result"),
            {"answered": answered, "failure": failure, "locale": locale},
        )
        say = out.get("say") if isinstance(out, dict) else None
        return say if isinstance(say, str) and say else None

    async def callback(self, preferred_time: str | None, reason: str) -> bool:
        out = await self._post(
            self._call("/callback"),
            {"preferredTime": preferred_time[:200] if preferred_time else None, "reason": reason},
        )
        return not (isinstance(out, dict) and out.get("declined"))

    async def event(self, kind: EventKind) -> None:
        await self._post(self._call("/events"), {"kind": kind})

    async def hearing(self, seq: int, words: int, edits: int) -> None:
        await self._post(self._call("/hearing"), {"seq": seq, "words": words, "edits": edits})

    async def recording(self, wav: bytes) -> None:
        await self._post(self._call("/recording"), content=wav, content_type="audio/wav")

    async def end(
        self,
        status: EndStatus = "COMPLETED",
        reason: str | None = None,
        stt_seconds: float = 0.0,
        tts_characters: int = 0,
        speech_provider: Literal["sarvam", "fake"] = "fake",
    ) -> None:
        await self._post(
            self._call("/end"),
            {
                "status": status,
                "reason": reason,
                "usage": {
                    "sttSeconds": round(stt_seconds, 1),
                    "ttsCharacters": tts_characters,
                    "speechProvider": speech_provider,
                },
            },
        )

    async def fake_model(
        self, system: str, messages: list[dict[str, Any]], tools: list[dict[str, Any]]
    ) -> dict[str, Any]:
        return await self._post(
            "/fake-model",
            {"system": system, "messages": messages, "tools": tools},
            with_call=False,
        )
