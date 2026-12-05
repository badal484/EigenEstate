import json

import httpx
import pytest
import respx

from eigen_voice.gateway import GatewayError, HttpGateway

from .fakes import CALL_ID, start_info

API = "http://api.test/api/v1"


@respx.mock
async def test_every_call_request_carries_the_service_token_and_the_call_token() -> None:
    start = respx.post(f"{API}/internal/voice/calls/{CALL_ID}/start").mock(
        return_value=httpx.Response(200, json=start_info().model_dump())
    )
    check = respx.post(f"{API}/internal/voice/calls/{CALL_ID}/check").mock(
        return_value=httpx.Response(200, json={"ok": True, "checked": 0, "misses": [], "ms": 2.1})
    )
    gw = HttpGateway(API, "service-token")
    await gw.start(CALL_ID)
    # The call id came from metadata; the token came from the API with service credentials.
    assert start.calls[0].request.headers["x-advisor-service-token"] == "service-token"
    assert "x-call-token" not in start.calls[0].request.headers
    res = await gw.check("Hello.")
    assert res.ok
    req = check.calls[0].request
    assert req.headers["x-advisor-service-token"] == "service-token"
    assert req.headers["x-call-token"] == "call-token-for-this-call"


@respx.mock
async def test_tools_are_called_with_the_callers_language() -> None:
    respx.post(f"{API}/internal/voice/calls/{CALL_ID}/start").mock(
        return_value=httpx.Response(200, json=start_info().model_dump())
    )
    tool = respx.post(f"{API}/internal/voice/calls/{CALL_ID}/tools/get_price_quote").mock(
        return_value=httpx.Response(
            200, json={"ok": True, "result": {"x": 1}, "errorCode": None, "handover": None, "ms": 4}
        )
    )
    gw = HttpGateway(API, "service-token")
    await gw.start(CALL_ID)
    await gw.tool("get_price_quote", {"projectId": "p"}, "hi")
    assert json.loads(tool.calls[0].request.content) == {
        "input": {"projectId": "p"},
        "locale": "hi",
    }


async def test_no_call_request_before_the_call_token_is_known() -> None:
    gw = HttpGateway(API, "service-token")
    with pytest.raises(RuntimeError):
        await gw.check("Hello.")


@respx.mock
async def test_refusals_raise() -> None:
    respx.post(f"{API}/internal/voice/calls/inbound").mock(return_value=httpx.Response(404))
    gw = HttpGateway(API, "service-token")
    with pytest.raises(GatewayError) as err:
        await gw.inbound("room", "+911234567890", None, None)
    assert err.value.status == 404


@respx.mock
async def test_recording_is_sent_as_wav_bytes() -> None:
    respx.post(f"{API}/internal/voice/calls/{CALL_ID}/start").mock(
        return_value=httpx.Response(200, json=start_info().model_dump())
    )
    rec = respx.post(f"{API}/internal/voice/calls/{CALL_ID}/recording").mock(
        return_value=httpx.Response(200, json={"ok": True})
    )
    gw = HttpGateway(API, "service-token")
    await gw.start(CALL_ID)
    await gw.recording(b"RIFF....WAVE")
    assert rec.calls[0].request.headers["content-type"] == "audio/wav"
    assert rec.calls[0].request.content == b"RIFF....WAVE"
