"""The model, streamed. Same model, prompt and tools as chat (the API says which at call start).

- `LiveKitAnthropicModel`: Claude through LiveKit's Anthropic plugin (needs ANTHROPIC_API_KEY).
- `GeminiModel`: Gemini through the Generative Language REST API (needs GEMINI_API_KEY).
- `GatewayFakeModel`: the API's scripted FAKE model, for tests, CI and local use without keys.

Messages use the same block format as @eigen/agent (text, tool_use, tool_result), so the API's
fake model and the conversation history stay identical across chat and voice.
"""

from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Literal, Protocol

from .gateway import Gateway, ToolSpec

log = logging.getLogger("eigen_voice")


@dataclass(frozen=True)
class TextDelta:
    text: str


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    input: dict[str, Any]
    # Gemini's "thought signature" for this call; sent back with it on the next request.
    signature: str | None = None


@dataclass(frozen=True)
class Finished:
    model: str
    input_tokens: int
    output_tokens: int
    # Of input_tokens, how many Gemini read from its prompt cache (billed at a tenth).
    cached_tokens: int = 0


ModelEvent = TextDelta | ToolCall | Finished
Message = dict[str, Any]


class ModelClient(Protocol):
    def stream(
        self, system: str, messages: list[Message], tools: list[ToolSpec], max_tokens: int
    ) -> AsyncIterator[ModelEvent]: ...


def assistant_message(text: str, calls: list[ToolCall]) -> Message:
    content: list[dict[str, Any]] = []
    if text.strip():
        content.append({"type": "text", "text": text})
    for c in calls:
        block: dict[str, Any] = {"type": "tool_use", "id": c.id, "name": c.name, "input": c.input}
        if c.signature:
            # Gemini 3+ refuses the next request unless its "thought signature" comes back.
            block["signature"] = c.signature
        content.append(block)
    return {"role": "assistant", "content": content}


_COMPLEX_TURN_RE = re.compile(
    r"\b(price|budget|cost|lakh|crore|emi|gst|rera|stamp|registration|document|aadhaar|"
    r"complaint|refund|legal|cancel|booking|discount|offer|possession|carpet)\b|"
    r"(कीमत|बजट|लाख|करोड़|रजिस्ट्रेशन|शिकायत|दस्तावेज़|बुकिंग)",
    re.I,
)


def route_model_for_turn(text: str, *, has_tools: bool = False) -> Literal["fast", "strong"]:
    """Use the fast model for simple turns; escalate to the stronger one for price/doc/complaint."""
    if has_tools or _COMPLEX_TURN_RE.search(text):
        return "strong"
    return "fast"


class RoutedModel:
    """Routes each turn to fast or strong ModelClient based on turn complexity."""

    def __init__(self, fast: ModelClient, strong: ModelClient) -> None:
        self._fast = fast
        self._strong = strong
        self.name = f"routed({getattr(fast, 'name', 'fast')}->{getattr(strong, 'name', 'strong')})"
        self.can_answer_without_tools = all(
            getattr(m, "can_answer_without_tools", False) for m in (fast, strong)
        )

    async def stream(
        self,
        system: str,
        messages: list[Message],
        tools: list[ToolSpec],
        max_tokens: int,
        **options: Any,
    ) -> AsyncIterator[ModelEvent]:
        last_user = ""
        has_tool_result = False
        for m in reversed(messages):
            if m.get("role") == "user":
                for b in m.get("content", []):
                    if b.get("type") == "tool_result":
                        has_tool_result = True
                    elif b.get("type") == "text":
                        last_user += " " + str(b.get("text", ""))
                break
        tier = route_model_for_turn(last_user, has_tools=has_tool_result)
        chosen = self._strong if tier == "strong" else self._fast
        async for ev in chosen.stream(system, messages, tools, max_tokens, **options):
            yield ev


class GatewayFakeModel:
    """The API's FAKE model. Its whole answer arrives at once; we stream it word by word."""

    def __init__(self, gateway: Gateway) -> None:
        self._gateway = gateway

    async def stream(
        self, system: str, messages: list[Message], tools: list[ToolSpec], max_tokens: int
    ) -> AsyncIterator[ModelEvent]:
        data = await self._gateway.fake_model(system, messages, [t.model_dump() for t in tools])
        out_chars = 0
        for block in data.get("content", []):
            if block.get("type") == "text":
                text = str(block.get("text", ""))
                out_chars += len(text)
                for piece in re.findall(r"\S+\s*", text):
                    yield TextDelta(piece)
            elif block.get("type") == "tool_use":
                yield ToolCall(
                    id=str(block["id"]),
                    name=str(block["name"]),
                    input=dict(block.get("input") or {}),
                )
        yield Finished(
            model=str(data.get("model", "fake")),
            input_tokens=len(json.dumps(messages)) // 4,
            output_tokens=out_chars // 4,
        )


def to_livekit_context(system: str, messages: list[Message]) -> Any:
    """Our block messages -> a LiveKit ChatContext (system first)."""
    from livekit.agents import llm

    items: list[Any] = [llm.ChatMessage(role="system", content=[system])]
    names: dict[str, str] = {}
    for m in messages:
        role = m.get("role")
        if role == "system_note":
            items.append(llm.ChatMessage(role="user", content=[f"[note] {m.get('text', '')}"]))
            continue
        texts: list[str] = []
        for b in m.get("content", []):
            kind = b.get("type")
            if kind == "text":
                texts.append(str(b.get("text", "")))
            elif kind == "tool_use":
                names[str(b["id"])] = str(b["name"])
                items.append(
                    llm.FunctionCall(
                        call_id=str(b["id"]),
                        name=str(b["name"]),
                        arguments=json.dumps(b.get("input") or {}),
                    )
                )
            elif kind == "tool_result":
                cid = str(b["toolUseId"])
                items.append(
                    llm.FunctionCallOutput(
                        call_id=cid,
                        name=names.get(cid, ""),
                        output=str(b.get("content", "")),
                        is_error=bool(b.get("isError", False)),
                    )
                )
        if texts:
            # Text before tool calls in the same turn: keep the order the model produced.
            idx = len(items)
            if role == "assistant":
                while idx > 0 and getattr(items[idx - 1], "type", "") == "function_call":
                    idx -= 1
            items.insert(idx, llm.ChatMessage(role=role or "user", content=["\n".join(texts)]))
    return llm.ChatContext(items)


def to_livekit_tools(tools: list[ToolSpec]) -> list[Any]:
    """Gateway tool specs as raw-schema tools. They are never run here: the gateway runs them."""
    from livekit.agents import function_tool

    out: list[Any] = []
    for spec in tools:

        async def _never(raw_arguments: dict[str, object]) -> None:  # pragma: no cover
            raise RuntimeError("voice tools run in the gateway, not in the worker")

        out.append(
            function_tool(
                _never,
                raw_schema={
                    "name": spec.name,
                    "description": spec.description,
                    "parameters": spec.inputSchema or {"type": "object", "properties": {}},
                },
            )
        )
    return out


class LiveKitAnthropicModel:
    def __init__(self, model_name: str, api_key: str, max_tokens: int) -> None:
        from livekit.plugins import anthropic

        self.name = model_name
        self._llm = anthropic.LLM(
            model=model_name, api_key=api_key, max_tokens=max_tokens, caching="ephemeral"
        )

    async def stream(
        self, system: str, messages: list[Message], tools: list[ToolSpec], max_tokens: int
    ) -> AsyncIterator[ModelEvent]:
        ctx = to_livekit_context(system, messages)
        input_tokens = output_tokens = 0
        async with self._llm.chat(chat_ctx=ctx, tools=to_livekit_tools(tools)) as stream:
            async for chunk in stream:
                if chunk.usage:
                    input_tokens = max(input_tokens, chunk.usage.prompt_tokens)
                    output_tokens = max(output_tokens, chunk.usage.completion_tokens)
                if not chunk.delta:
                    continue
                if chunk.delta.content:
                    yield TextDelta(chunk.delta.content)
                for call in chunk.delta.tool_calls:
                    try:
                        args = json.loads(call.arguments or "{}")
                    except json.JSONDecodeError:
                        args = {}
                    yield ToolCall(id=call.call_id, name=call.name, input=args)
        yield Finished(model=self.name, input_tokens=input_tokens, output_tokens=output_tokens)


#: The default voice model (VOICE_GEMINI_MODEL overrides it). gemini-2.5-flash-lite was the
#: fastest in the round 3 bench, but Google stopped offering it to new users (404 "no longer
#: available"): on 10 Dec every turn first lost a round trip to it, and when the one model left
#: was busy there was no backup, so the caller was handed to a person twice.
#: gemini-3.1-flash-lite costs less than 3.5 (input $0.25 against $0.30 per million tokens,
#: output $1.50 against $2.50; aistudio.google.com/docs/pricing, checked 10 Dec), so it is the
#: default (ADR 0079, docs/voice/experiments.md #23) and 3.5 is the backup.
FALLBACK_GEMINI_MODEL = "gemini-3.1-flash-lite"
#: Tried in order when the voice model fails before saying anything (busy, quota, refused).
#: Each Gemini model has its own quota, so a different model is a real backup.
BACKUP_GEMINI_MODELS = (FALLBACK_GEMINI_MODEL, "gemini-3.5-flash-lite")


def thinking_config(model: str) -> dict[str, Any]:
    """The fastest "thinking" setting each Gemini family accepts (voice needs a quick first word).

    Gemini 2.5 flash models take `thinkingBudget: 0`; Gemini 3+ refuses it with 400
    INVALID_ARGUMENT (every voice turn failed and was handed to a person) and takes
    `thinkingLevel: "minimal"` instead. Pro models cannot switch thinking off: leave them alone.
    """
    if "pro" in model:
        return {}
    if model.startswith("gemini-2.5"):
        return {"thinkingConfig": {"thinkingBudget": 0}}
    if re.match(r"^gemini-[3-9]", model):
        return {"thinkingConfig": {"thinkingLevel": "minimal"}}
    return {}


#: Models that answered 429 (quota or rate limit) or 404 (retired) and until when (monotonic
#: seconds): later turns go straight to a backup instead of waiting for the same refusal.
_RESTING: dict[str, float] = {}
#: The free tier's limit is per minute (15 requests a minute per model, seen 10 Dec): a minute's
#: rest is enough, and a longer one left the call with no model at all.
REST_AFTER_429_S = 60.0
#: A model that gave no first word in time rests briefly, so the retry goes to the backup
#: (10 Dec call 115fcde3: the same model stalled twice and the caller was handed over).
REST_AFTER_SLOW_S = 30.0
#: A model Google no longer serves to this key stays refused: skip it for the rest of the day.
REST_AFTER_404_S = 6 * 3600.0


def _resting(model: str, now: float) -> bool:
    until = _RESTING.get(model)
    return until is not None and until > now


def rest_slow_model(name: str) -> None:
    """Sends the next request to the backup model for a while (the named one stalled)."""
    _RESTING[name] = max(_RESTING.get(name, 0.0), time.monotonic() + REST_AFTER_SLOW_S)


GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"


def _tool_declarations(tools: list[ToolSpec]) -> list[dict[str, Any]]:
    return [
        {
            "functionDeclarations": [
                {
                    "name": t.name,
                    "description": t.description,
                    "parametersJsonSchema": t.inputSchema or {"type": "object", "properties": {}},
                }
                for t in tools
            ]
        }
    ]


def _cache_key(system: str, tools: list[ToolSpec]) -> str:
    import hashlib

    raw = json.dumps([system, _tool_declarations(tools) if tools else []], sort_keys=True)
    return hashlib.sha256(raw.encode()).hexdigest()


class GeminiModel:
    """Gemini via the Generative Language SSE REST API."""

    #: `stream(..., speak_only=True)` answers in words only (the tools stay declared, so a
    #: history with tool calls is still valid, but the model may not call one).
    can_answer_without_tools = True

    def __init__(self, model_name: str, api_key: str, max_tokens: int) -> None:
        self.name = model_name
        self._api_key = api_key
        self._max_tokens = max_tokens
        self._client: Any = None
        #: The call's instructions and tools, stored once at Google (explicit context cache):
        #: every request then sends only the conversation, and the stored part is billed at a
        #: tenth of the price (11 Dec: about 5,000 of every request's tokens were the same).
        self._cache_name: str | None = None
        self._cache_key: str | None = None
        #: The same, stored with "words only" (tool calls off) for the speak-only spare answer:
        #: Google refuses toolConfig next to a cache, so the setting is stored with it instead.
        self._speak_cache_name: str | None = None

    @property
    def cache_ready(self) -> bool:
        return self._cache_name is not None

    @property
    def spare_affordable(self) -> bool:
        """The speak-only spare answer costs about as little as the main one: no cache at all
        (both pay full price, as before 11 Dec), or both have their stored instructions."""
        return self._cache_name is None or self._speak_cache_name is not None

    async def prepare_cache(self, system: str, tools: list[ToolSpec], ttl_s: float) -> bool:
        """Stores the instructions and tools for this call, twice: as they are, and with tool
        calls off for the speak-only spare. False (and plain requests) when Google refuses (too
        short, model without caching, quota): the call is unchanged."""
        import asyncio

        import httpx

        if self._client is None:
            self._client = httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=3.0))
        body: dict[str, Any] = {
            "model": f"models/{self.name}",
            "systemInstruction": {"parts": [{"text": system}]},
            "ttl": f"{max(60, int(ttl_s))}s",
        }
        if tools:
            body["tools"] = _tool_declarations(tools)
        speak_body = (
            {**body, "toolConfig": {"functionCallingConfig": {"mode": "NONE"}}} if tools else None
        )
        main, speak = await asyncio.gather(
            self._create_cache(body),
            self._create_cache(speak_body) if speak_body else _none(),
        )
        if main is None:
            if speak:
                await self._delete_cache(speak)
            return False
        self._cache_name = main
        self._speak_cache_name = speak
        self._cache_key = _cache_key(system, tools)
        return True

    async def _create_cache(self, body: dict[str, Any]) -> str | None:
        import httpx

        try:
            resp = await self._client.post(
                f"{GEMINI_BASE}/cachedContents",
                headers={"Content-Type": "application/json", "x-goog-api-key": self._api_key},
                json=body,
                timeout=10.0,
            )
        except httpx.HTTPError as e:
            log.info("model cache not created (%s); plain requests", type(e).__name__)
            return None
        if resp.status_code != 200:
            kind = "speak-only " if "toolConfig" in body else ""
            log.info("model %scache not created (%s); plain requests", kind, resp.status_code)
            return None
        return str(resp.json().get("name") or "") or None

    async def _delete_cache(self, name: str) -> None:
        try:
            await self._client.delete(
                f"{GEMINI_BASE}/{name}", headers={"x-goog-api-key": self._api_key}, timeout=5.0
            )
        except Exception as e:  # noqa: BLE001 - it expires anyway
            log.info("model cache not deleted (%s)", type(e).__name__)

    async def release(self) -> None:
        """Deletes the call's caches (they also expire by themselves)."""
        names = [n for n in (self._cache_name, self._speak_cache_name) if n]
        self._cache_name = self._speak_cache_name = None
        if self._client is None:
            return
        for name in names:
            await self._delete_cache(name)

    async def warm(self) -> None:
        """Opens the connection to Google while the phone rings (10 Dec: connecting and the
        secure handshake took over 4 s from the office line, and the caller's first sentence
        paid for it)."""
        import contextlib

        import httpx

        if self._client is None:
            self._client = httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=3.0))
        with contextlib.suppress(httpx.HTTPError):  # the first real request connects instead
            await self._client.get("https://generativelanguage.googleapis.com/", timeout=8.0)

    def rest_slow(self) -> None:
        """The last request stalled: the retry and the next turns use the backup model."""
        rest_slow_model(self.name)

    async def stream(
        self,
        system: str,
        messages: list[Message],
        tools: list[ToolSpec],
        max_tokens: int,
        speak_only: bool = False,
    ) -> AsyncIterator[ModelEvent]:
        import httpx

        tool_names: dict[str, str] = {}
        for m in messages:
            if m.get("role") != "assistant":
                continue
            for b in m.get("content", []):
                if b.get("type") == "tool_use" and b.get("id") and b.get("name"):
                    tool_names[str(b["id"])] = str(b["name"])

        contents: list[dict[str, Any]] = []
        for m in messages:
            role = m.get("role")
            if role == "system_note":
                note_text = f"[System note: {m.get('text', '')}]"
                contents.append({"role": "user", "parts": [{"text": note_text}]})
                continue
            parts: list[dict[str, Any]] = []
            for b in m.get("content", []):
                btype = b.get("type")
                if btype == "text":
                    parts.append({"text": b.get("text", "")})
                elif btype == "tool_use":
                    args = b.get("input") if isinstance(b.get("input"), dict) else {}
                    part: dict[str, Any] = {
                        "functionCall": {"name": b.get("name", ""), "args": args}
                    }
                    if b.get("signature"):
                        part["thoughtSignature"] = b["signature"]
                    parts.append(part)
                elif btype == "tool_result":
                    raw = b.get("content", "")
                    if b.get("isError"):
                        fn_resp: dict[str, Any] = {"error": raw}
                    else:
                        try:
                            parsed = json.loads(raw)
                            fn_resp = parsed if isinstance(parsed, dict) else {"result": parsed}
                        except Exception:
                            fn_resp = {"result": raw}
                    tool_use_id = str(b.get("toolUseId", ""))
                    parts.append(
                        {
                            "functionResponse": {
                                "name": tool_names.get(tool_use_id, tool_use_id),
                                "response": fn_resp,
                            }
                        }
                    )
            contents.append({"role": "model" if role == "assistant" else "user", "parts": parts})

        gen_config: dict[str, Any] = {"maxOutputTokens": max_tokens or self._max_tokens}

        body: dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "generationConfig": gen_config,
        }
        if tools:
            body["tools"] = _tool_declarations(tools)
            if speak_only:
                body["toolConfig"] = {"functionCallingConfig": {"mode": "NONE"}}
        # The stored instructions replace system and tools (only for the model they were stored
        # for, and never with toolConfig: Google refuses both together).
        cache_for: str | None = None
        cache_name = self._speak_cache_name if speak_only else self._cache_name
        if cache_name and self._cache_key == _cache_key(system, tools):
            cache_for = self.name

        input_tokens = output_tokens = cached_tokens = 0
        call_seq = 0
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=3.0))
        # Each Gemini model has its own quota (the free tier allows 20 requests a day per model):
        # the backups are different models, so one exhausted model does not end the call.
        models_to_try = [self.name] + [m for m in BACKUP_GEMINI_MODELS if m != self.name]
        now = time.monotonic()
        awake = [m for m in models_to_try if not _resting(m, now)]
        # All resting: the one free again soonest goes first (a busy model before a retired one).
        models_to_try = awake or sorted(models_to_try, key=lambda m: _RESTING.get(m, 0.0))

        used_model = self.name
        attempts: list[tuple[str, bool]] = []
        for candidate in models_to_try:
            if candidate == cache_for:
                attempts.append((candidate, True))
            attempts.append((candidate, False))
        for idx, (candidate, cached) in enumerate(attempts):
            cache_name = self._speak_cache_name if speak_only else self._cache_name
            if cached and not cache_name:
                continue  # the cache was found gone on an earlier attempt
            cand_url = f"{GEMINI_BASE}/models/{candidate}:streamGenerateContent?alt=sse"
            body["generationConfig"] = {**gen_config, **thinking_config(candidate)}
            if cached:
                req_body: dict[str, Any] = {
                    "cachedContent": cache_name,
                    "contents": contents,
                    "generationConfig": body["generationConfig"],
                }
            else:
                req_body = body
            last = idx + 1 == len(attempts)
            try:
                opened = self._client.stream(
                    "POST",
                    cand_url,
                    headers={"Content-Type": "application/json", "x-goog-api-key": self._api_key},
                    json=req_body,
                )
                resp = await opened.__aenter__()
            except httpx.TransportError:
                # Could not reach the model at all: nothing was said yet, so try the next one.
                if last:
                    raise
                continue
            try:
                if cached and resp.status_code in (400, 403, 404):
                    # Expired or refused cache: the same model answers without it.
                    log.info("model cache unusable (%s); plain requests", resp.status_code)
                    if speak_only:
                        self._speak_cache_name = None
                    else:
                        self._cache_name = None
                    continue
                if resp.status_code == 429:
                    _RESTING[candidate] = time.monotonic() + REST_AFTER_429_S
                elif resp.status_code == 404:
                    _RESTING[candidate] = time.monotonic() + REST_AFTER_404_S
                if resp.status_code not in (200, 401, 403) and not last:
                    # Busy, overloaded, retired or a setting this model refuses (400/404):
                    # nothing was said yet, so the backup model answers instead.
                    continue
                if resp.status_code != 200:
                    reason = (await resp.aread()).decode("utf-8", "replace")[:300]
                    raise httpx.HTTPStatusError(
                        f"{candidate} answered {resp.status_code}: {reason}",
                        request=resp.request,
                        response=resp,
                    )
                used_model = candidate
                async for line in resp.aiter_lines():
                    trimmed = line.strip()
                    if not trimmed.startswith("data:"):
                        continue
                    payload = trimmed[5:].strip()
                    if not payload or payload == "[DONE]":
                        continue
                    chunk = json.loads(payload)
                    meta = chunk.get("usageMetadata") or {}
                    if meta:
                        input_tokens = max(input_tokens, int(meta.get("promptTokenCount") or 0))
                        cached_tokens = max(
                            cached_tokens, int(meta.get("cachedContentTokenCount") or 0)
                        )
                        output_tokens = max(
                            output_tokens,
                            int(meta.get("candidatesTokenCount") or 0)
                            + int(meta.get("thoughtsTokenCount") or 0),
                        )
                    for cand in chunk.get("candidates") or []:
                        for part in (cand.get("content") or {}).get("parts") or []:
                            if "text" in part and not part.get("thought"):
                                yield TextDelta(part["text"])
                            elif "functionCall" in part:
                                fc = part["functionCall"]
                                call_seq += 1
                                yield ToolCall(
                                    id=fc.get("id") or f"gemini_call_{call_seq}",
                                    name=fc.get("name", ""),
                                    input=fc.get("args")
                                    if isinstance(fc.get("args"), dict)
                                    else {},
                                    signature=part.get("thoughtSignature"),
                                )
                break
            finally:
                await opened.__aexit__(None, None, None)
        yield Finished(
            model=used_model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cached_tokens=cached_tokens,
        )


def gateway_only_llm() -> Any:
    """The session needs a model object, but replies come only from our llm_node."""
    from livekit.agents import llm

    class GatewayOnlyLLM(llm.LLM):
        @property
        def model(self) -> str:
            return "eigen-voice-gateway"

        @property
        def provider(self) -> str:
            return "eigen"

        def chat(self, **_: Any) -> Any:
            raise RuntimeError("replies come from the voice gateway turn engine (llm_node)")

    return GatewayOnlyLLM()


async def _none() -> None:
    return None
