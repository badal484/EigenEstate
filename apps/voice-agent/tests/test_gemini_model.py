"""Gemini 3+ refuses a follow-up request unless each tool call's "thought signature" comes back."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from eigen_voice.model import Finished, GeminiModel, ToolCall, assistant_message

SIGNATURE = "sig-abc123"


def _sse(chunk: dict[str, Any]) -> bytes:
    return f"data: {json.dumps(chunk)}\n\n".encode()


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    bodies: list[dict[str, Any]] = []
    replies = [
        {
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "functionCall": {
                                    "name": "search_projects",
                                    "args": {"city": "Pune"},
                                },
                                "thoughtSignature": SIGNATURE,
                            }
                        ]
                    }
                }
            ]
        },
        {"candidates": [{"content": {"parts": [{"text": "Riverside Greens."}]}}]},
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(200, content=_sse(replies.pop(0)))

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    return bodies


async def test_tool_call_signature_is_sent_back(sent: list[dict[str, Any]]) -> None:
    model = GeminiModel("gemini-3.5-flash-lite", "test-key", 200)
    messages: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "Pune?"}]}]
    events = [e async for e in model.stream("sys", messages, [], 200)]
    call = next(e for e in events if isinstance(e, ToolCall))
    assert call.signature == SIGNATURE

    messages.append(assistant_message("", [call]))
    messages.append(
        {
            "role": "user",
            "content": [{"type": "tool_result", "toolUseId": call.id, "content": "{}"}],
        }
    )
    events = [e async for e in model.stream("sys", messages, [], 200)]
    assert isinstance(events[-1], Finished)
    model_turn = sent[1]["contents"][1]
    assert model_turn["role"] == "model"
    assert model_turn["parts"][0]["thoughtSignature"] == SIGNATURE
