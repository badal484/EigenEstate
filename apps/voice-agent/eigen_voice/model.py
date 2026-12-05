"""The model, streamed. Same model, prompt and tools as chat (the API says which at call start).

- `LiveKitAnthropicModel`: Claude through LiveKit's Anthropic plugin (needs ANTHROPIC_API_KEY).
- `GatewayFakeModel`: the API's scripted FAKE model, for tests, CI and local use without keys.

Messages use the same block format as @eigen/agent (text, tool_use, tool_result), so the API's
fake model and the conversation history stay identical across chat and voice.
"""

from __future__ import annotations

import json
import re
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Protocol

from .gateway import Gateway, ToolSpec


@dataclass(frozen=True)
class TextDelta:
    text: str


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    input: dict[str, Any]


@dataclass(frozen=True)
class Finished:
    model: str
    input_tokens: int
    output_tokens: int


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
        content.append({"type": "tool_use", "id": c.id, "name": c.name, "input": c.input})
    return {"role": "assistant", "content": content}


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
