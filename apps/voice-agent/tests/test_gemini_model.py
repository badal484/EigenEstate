"""Gemini 3+ refuses a follow-up request unless each tool call's "thought signature" comes back."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest

from eigen_voice.model import Finished, GeminiModel, TextDelta, ToolCall, assistant_message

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


def test_thinking_setting_matches_the_model_family() -> None:
    from eigen_voice.model import thinking_config

    # Gemini 3+ refuses thinkingBudget 0 (400 INVALID_ARGUMENT): every voice turn failed.
    assert thinking_config("gemini-3.5-flash-lite") == {
        "thinkingConfig": {"thinkingLevel": "minimal"}
    }
    assert thinking_config("gemini-2.5-flash-lite") == {"thinkingConfig": {"thinkingBudget": 0}}
    assert thinking_config("gemini-2.5-pro") == {}


@pytest.mark.parametrize("status", [400, 404, 429, 500, 503])
async def test_a_refused_model_falls_back_before_anything_is_said(
    monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    urls: list[str] = []
    configs: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        urls.append(str(request.url))
        configs.append(json.loads(request.content)["generationConfig"])
        if "gemini-3.5-flash-lite" in str(request.url):
            return httpx.Response(status, content=b'{"error":{"message":"no"}}')
        return httpx.Response(
            200, content=_sse({"candidates": [{"content": {"parts": [{"text": "Haan ji."}]}}]})
        )

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    model = GeminiModel("gemini-3.5-flash-lite", "test-key", 200)
    messages: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "hello"}]}]
    events = [e async for e in model.stream("sys", messages, [], 200)]
    texts = [e.text for e in events if isinstance(e, TextDelta)]
    assert texts == ["Haan ji."]
    assert isinstance(events[-1], Finished) and events[-1].model == "gemini-3.1-flash-lite"
    assert len(urls) == 2
    assert configs[1]["thinkingConfig"] == {"thinkingLevel": "minimal"}


async def test_a_bad_key_is_not_hidden_by_the_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        return httpx.Response(403, content=b"{}")

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    model = GeminiModel("gemini-3.5-flash-lite", "test-key", 200)
    messages: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "hello"}]}]
    with pytest.raises(httpx.HTTPStatusError):
        _ = [e async for e in model.stream("sys", messages, [], 200)]
    assert len(calls) == 1


async def test_an_exhausted_model_falls_back_to_a_different_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The free tier allows 20 requests a day per model: 2.5-flash-lite ran out mid-call.
    urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        urls.append(str(request.url))
        if "gemini-2.5-flash-lite" in str(request.url):
            return httpx.Response(429, content=b'{"error":{"message":"quota"}}')
        return httpx.Response(
            200, content=_sse({"candidates": [{"content": {"parts": [{"text": "Ji."}]}}]})
        )

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    model = GeminiModel("gemini-2.5-flash-lite", "test-key", 200)
    messages: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "hello"}]}]
    events = [e async for e in model.stream("sys", messages, [], 200)]
    assert isinstance(events[-1], Finished) and events[-1].model == "gemini-3.1-flash-lite"
    assert len(urls) == 2


@pytest.fixture(autouse=True)
def _no_resting_models() -> Any:
    from eigen_voice import model as m

    m._RESTING.clear()
    yield
    m._RESTING.clear()


async def test_a_model_out_of_quota_is_skipped_on_the_next_turns(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Asking the exhausted model first on every reply added a refused round trip each time.
    urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        urls.append(str(request.url))
        if "gemini-2.5-flash-lite" in str(request.url):
            return httpx.Response(429, content=b'{"error":{"message":"quota"}}')
        return httpx.Response(
            200, content=_sse({"candidates": [{"content": {"parts": [{"text": "Ji."}]}}]})
        )

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    model = GeminiModel("gemini-2.5-flash-lite", "test-key", 200)
    messages: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "hello"}]}]
    _ = [e async for e in model.stream("sys", messages, [], 200)]
    assert len(urls) == 2
    events = [e async for e in model.stream("sys", messages, [], 200)]
    assert len(urls) == 3 and "gemini-2.5-flash-lite" not in urls[-1]
    assert isinstance(events[-1], Finished) and events[-1].model == "gemini-3.1-flash-lite"


async def test_speak_only_forbids_tool_calls_but_keeps_them_declared(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(
            200, content=_sse({"candidates": [{"content": {"parts": [{"text": "Ji."}]}}]})
        )

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    from eigen_voice.gateway import ToolSpec

    tools = [ToolSpec(name="update_requirements", description="d", inputSchema={})]
    model = GeminiModel("gemini-3.5-flash-lite", "test-key", 200)
    messages: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "hello"}]}]
    _ = [e async for e in model.stream("sys", messages, tools, 200, speak_only=True)]
    _ = [e async for e in model.stream("sys", messages, tools, 200)]
    assert bodies[0]["toolConfig"] == {"functionCallingConfig": {"mode": "NONE"}}
    assert bodies[0]["tools"] and "toolConfig" not in bodies[1]


async def test_a_retired_default_model_is_skipped_and_the_backup_answers(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 10 Dec: an old setting named gemini-2.5-flash-lite (404 "no longer available to new
    # users"): every turn lost a round trip to it before the real model answered.
    urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        urls.append(str(request.url))
        if "gemini-2.5-flash-lite" in str(request.url):
            return httpx.Response(404, content=b'{"error":{"message":"no longer available"}}')
        return httpx.Response(
            200, content=_sse({"candidates": [{"content": {"parts": [{"text": "Ji."}]}}]})
        )

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    model = GeminiModel("gemini-2.5-flash-lite", "test-key", 200)
    messages: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "hello"}]}]
    _ = [e async for e in model.stream("sys", messages, [], 200)]
    assert len(urls) == 2
    _ = [e async for e in model.stream("sys", messages, [], 200)]
    assert len(urls) == 3 and "gemini-2.5-flash-lite" not in urls[-1]


async def test_when_every_model_rests_the_busy_one_goes_before_the_retired_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from eigen_voice import model as m

    urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        urls.append(str(request.url))
        return httpx.Response(
            200, content=_sse({"candidates": [{"content": {"parts": [{"text": "Ji."}]}}]})
        )

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    now = m.time.monotonic()
    m._RESTING["gemini-2.5-flash-lite"] = now + m.REST_AFTER_404_S
    m._RESTING["gemini-3.5-flash-lite"] = now + m.REST_AFTER_429_S
    m._RESTING["gemini-3.1-flash-lite"] = now + m.REST_AFTER_429_S + 5
    model = GeminiModel("gemini-2.5-flash-lite", "test-key", 200)
    messages: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "hello"}]}]
    _ = [e async for e in model.stream("sys", messages, [], 200)]
    assert "gemini-3.5-flash-lite" in urls[0]


def test_the_default_voice_model_is_one_google_still_serves() -> None:
    from eigen_voice.config import load_settings

    # 10 Dec: 3.5 flash-lite gave first words in about 1 s, 3.1 flash-lite in 3 to 9 s.
    assert load_settings({}).voice_gemini_model == "gemini-3.5-flash-lite"


async def test_cached_prompt_tokens_are_reported(monkeypatch: pytest.MonkeyPatch) -> None:
    """Gemini bills the cached part of the prompt at a tenth: the count reaches the cost."""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            content=_sse(
                {
                    "candidates": [{"content": {"parts": [{"text": "Achha."}]}}],
                    "usageMetadata": {
                        "promptTokenCount": 5000,
                        "cachedContentTokenCount": 4096,
                        "candidatesTokenCount": 4,
                    },
                }
            ),
        )

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    model = GeminiModel("gemini-3.1-flash-lite", "test-key", 200)
    messages: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "hello"}]}]
    events = [e async for e in model.stream("sys", messages, [], 200)]
    done = events[-1]
    assert isinstance(done, Finished)
    assert (done.input_tokens, done.cached_tokens, done.output_tokens) == (5000, 4096, 4)


def test_a_model_that_stalled_rests_so_the_retry_uses_the_backup() -> None:
    """10 Dec call 115fcde3: the same model stalled twice and the caller was handed over."""
    import time

    from eigen_voice import model as m

    m._RESTING.clear()
    try:
        GeminiModel("gemini-3.1-flash-lite", "test-key", 256).rest_slow()
        now = time.monotonic()
        assert m._resting("gemini-3.1-flash-lite", now)
        assert not m._resting("gemini-3.5-flash-lite", now)
        assert m._resting("gemini-3.1-flash-lite", now + m.REST_AFTER_SLOW_S + 1) is False
    finally:
        m._RESTING.clear()


async def test_warm_opens_the_connection_and_never_raises() -> None:
    """10 Dec: connecting to Google took over 4 s; the call opens it while the phone rings."""

    class Client:
        def __init__(self, fail: bool) -> None:
            self.fail = fail
            self.urls: list[str] = []

        async def get(self, url: str, **_kw: object) -> None:
            self.urls.append(url)
            if self.fail:
                raise httpx.ConnectTimeout("slow line")

    for fail in (False, True):
        model = GeminiModel("gemini-3.5-flash-lite", "test-key", 256)
        model._client = Client(fail)
        await model.warm()
        assert model._client.urls == ["https://generativelanguage.googleapis.com/"]


# ------------------------------------------------------------------ stored instructions (cost)


def _google(
    monkeypatch: pytest.MonkeyPatch,
    gen_status: list[int] | None = None,
    refuse_words_only: bool = False,
) -> list[Any]:
    """A fake Google: creates caches, answers requests, records what was sent."""
    seen: list[Any] = []
    statuses = list(gen_status or [])

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content) if request.content else None
        seen.append((request.method, request.url.path, body))
        if request.url.path.endswith("/cachedContents"):
            words_only = "toolConfig" in (body or {})
            if words_only and refuse_words_only:
                return httpx.Response(400, json={"error": {"message": "refused"}})
            return httpx.Response(
                200, json={"name": "cachedContents/words" if words_only else "cachedContents/abc"}
            )
        if request.method == "DELETE":
            return httpx.Response(200, json={})
        status = statuses.pop(0) if statuses else 200
        if status != 200:
            return httpx.Response(status, json={"error": {"message": "cache gone"}})
        return httpx.Response(
            200, content=_sse({"candidates": [{"content": {"parts": [{"text": "Achha."}]}}]})
        )

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    import eigen_voice.model as m

    m._RESTING.clear()
    return seen


def _tools() -> list[Any]:
    from eigen_voice.gateway import ToolSpec

    return [ToolSpec(name="update_requirements", description="Save it.", inputSchema={})]


MSGS: list[Any] = [{"role": "user", "content": [{"type": "text", "text": "hello"}]}]


async def test_instructions_are_stored_once_and_requests_send_only_the_talk(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen = _google(monkeypatch)
    model = GeminiModel("gemini-3.5-flash-lite", "test-key", 200)
    assert await model.prepare_cache("long instructions", _tools(), 900)
    assert model.cache_ready and model.spare_affordable
    created = [b for _, path, b in seen if path.endswith("/cachedContents")]
    assert len(created) == 2 and all(b["ttl"] == "900s" for b in created)
    assert all(b["systemInstruction"]["parts"][0]["text"] == "long instructions" for b in created)
    # The second is stored with tool calls off, for the speak-only spare answer.
    assert [b.get("toolConfig") for b in created].count(
        {"functionCallingConfig": {"mode": "NONE"}}
    ) == 1

    _ = [e async for e in model.stream("long instructions", MSGS, _tools(), 200)]
    sent = seen[-1][2]
    assert sent["cachedContent"] == "cachedContents/abc"
    assert "systemInstruction" not in sent and "tools" not in sent

    # Other instructions go in full, as before.
    _ = [e async for e in model.stream("other", MSGS, _tools(), 200)]
    assert "cachedContent" not in seen[-1][2]
    # The speak-only spare uses its own stored, words-only instructions.
    _ = [e async for e in model.stream("long instructions", MSGS, _tools(), 200, speak_only=True)]
    sent = seen[-1][2]
    assert sent["cachedContent"] == "cachedContents/words"
    assert "toolConfig" not in sent and "tools" not in sent

    await model.release()
    assert [m for m, _, _ in seen[-2:]] == ["DELETE", "DELETE"] and not model.cache_ready


async def test_without_the_words_only_cache_the_spare_is_not_affordable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen = _google(monkeypatch, refuse_words_only=True)
    model = GeminiModel("gemini-3.5-flash-lite", "test-key", 200)
    assert await model.prepare_cache("long instructions", _tools(), 900)
    assert model.cache_ready and not model.spare_affordable
    # A speak-only request (if one is made) still goes in full, with tool calls off.
    _ = [e async for e in model.stream("long instructions", MSGS, _tools(), 200, speak_only=True)]
    assert "cachedContent" not in seen[-1][2] and "toolConfig" in seen[-1][2]
    # No cache at all: the spare costs the same as the main request, as before 11 Dec.
    assert GeminiModel("gemini-3.5-flash-lite", "test-key", 200).spare_affordable


async def test_an_expired_cache_falls_back_to_a_full_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen = _google(monkeypatch, gen_status=[404])
    model = GeminiModel("gemini-3.5-flash-lite", "test-key", 200)
    await model.prepare_cache("long instructions", _tools(), 900)
    events = [e async for e in model.stream("long instructions", MSGS, _tools(), 200)]
    assert any(isinstance(e, TextDelta) for e in events)
    assert "cachedContent" in seen[-2][2] and "systemInstruction" in seen[-1][2]
    assert not model.cache_ready  # later requests go in full


async def test_a_refused_cache_leaves_the_call_unchanged(monkeypatch: pytest.MonkeyPatch) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"error": {"message": "too few tokens"}})

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", client)
    model = GeminiModel("gemini-3.5-flash-lite", "test-key", 200)
    assert await model.prepare_cache("short", [], 900) is False
    assert not model.cache_ready
