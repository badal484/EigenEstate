"""Plivo Koyal text-to-speech (ADR 0069): the request, the audio frames and the engine router."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from aiohttp import WSMsgType, web
from aiohttp.test_utils import TestServer

from eigen_voice.koyal import KoyalOptions, KoyalTTS, SpeechRouter, _fields, split_audio_frame
from eigen_voice.speech import (
    DEFAULT_VOICES,
    KOYAL_VOICES,
    koyal_language,
    tts_model_for,
    tts_options,
    uses_koyal,
)

VOICE_API = Path(__file__).resolve().parents[3] / "packages" / "shared" / "src" / "voice-api.ts"


def test_koyal_voices_match_the_shared_list() -> None:
    ts = VOICE_API.read_text("utf-8")
    block = ts[ts.index("export const KOYAL_VOICES") : ts.index("export const KOYAL_VOICES_BY")]
    shared = {
        name: (vid, lang)
        for name, vid, lang in re.findall(
            r'(koyal_\w+): \{ id: "([^"]+)", language: "([^"]+)" \}', block
        )
    }
    assert shared == KOYAL_VOICES


def test_the_voice_name_decides_the_engine() -> None:
    assert tts_model_for("koyal_ritika_hi") == "koyal-v1"
    assert tts_model_for("roopa_hi_conversational") == "bulbul:v4-flash"
    assert uses_koyal({"hi": "koyal_ritika_hi"})
    assert not uses_koyal({"hi": "roopa_hi_conversational"})
    # Without Plivo keys a Koyal voice falls back to that language's Sarvam default.
    assert (
        tts_options("hi", {"hi": "koyal_ritika_hi"}, koyal=False)["speaker"]
        == (DEFAULT_VOICES["hi"])
    )


def test_a_hindi_voice_speaks_english_without_a_language() -> None:
    assert koyal_language("koyal_ritika_hi", "hi") == "hi"
    assert koyal_language("koyal_ritika_hi", "en") is None
    assert koyal_language("koyal_prerna_en", "en") == "en-IN"
    fields = _fields(KoyalOptions(voice="koyal_ritika_hi", locale="en", pace=2.0))
    assert "language" not in fields
    assert fields["voice_id"] == KOYAL_VOICES["koyal_ritika_hi"][0]
    assert fields["pace"] == 1.2  # Koyal's limit
    assert fields["output_format"] == {
        "container": "raw",
        "encoding": "pcm_s16le",
        "sample_rate": 24000,
    }


def test_audio_frames_carry_their_context() -> None:
    frame = len(b"ctx1").to_bytes(2, "little") + b"ctx1" + b"\x01\x02\x03\x04"
    assert split_audio_frame(frame) == ("ctx1", b"\x01\x02\x03\x04")


async def _fake_koyal(received: list[dict[str, Any]]) -> TestServer:
    async def realtime(request: web.Request) -> web.WebSocketResponse:
        assert request.headers["Authorization"].startswith("Basic ")
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            data = json.loads(msg.data)
            received.append(data)
            if data.get("finish"):
                cid = data["context_id"].encode()
                audio = b"\x00\x01" * 2400  # 0.1 s of 24 kHz audio
                await ws.send_bytes(len(cid).to_bytes(2, "little") + cid + audio)
                # Audio of another (interrupted) context is ignored.
                await ws.send_bytes((5).to_bytes(2, "little") + b"other" + audio)
                await ws.send_str(json.dumps({"type": "done", "context_id": data["context_id"]}))
        return ws

    app = web.Application()
    app.router.add_get("/v1/Account/MA_TEST/TTS/Realtime", realtime)
    server = TestServer(app)
    await server.start_server()
    return server


async def test_a_reply_streams_through_one_context() -> None:
    received: list[dict[str, Any]] = []
    server = await _fake_koyal(received)
    koyal = KoyalTTS(
        auth_id="MA_TEST",
        auth_token="test-token",
        voice="koyal_ritika_hi",
        locale="hi",
        ws_url=str(server.make_url("")).replace("http", "ws"),
    )
    try:
        stream = koyal.stream()
        stream.push_text("अच्छा, Baner में 2 BHK ")
        stream.push_text("का price लगभग तिहत्तर लाख है।")
        stream.end_input()
        samples = sum([ev.frame.samples_per_channel async for ev in stream])
        await stream.aclose()
    finally:
        await koyal.aclose()
        await server.close()
    assert samples == 2400  # only this context's audio
    texts = [m for m in received if m.get("text")]
    assert len(texts) == 2 and len({m["context_id"] for m in received}) == 1
    # The first message carries the voice and language; the rest only text.
    assert texts[0]["voice_id"] == KOYAL_VOICES["koyal_ritika_hi"][0]
    assert texts[0]["language"] == "hi"
    assert "voice_id" not in texts[1]
    assert received[-1]["finish"] is True


class _Engine:
    """A stand-in speech engine that records the options it was given."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.options: dict[str, Any] = {}
        self.handlers: list[str] = []

    def on(self, event: str, _cb: Any) -> None:
        self.handlers.append(event)

    def update_options(self, **options: Any) -> None:
        self.options = options

    def stream(self, **_: Any) -> str:
        return f"{self.name}-stream"

    async def aclose(self) -> None:
        return None


def test_the_router_picks_the_engine_by_voice() -> None:
    voices = {"hi": "koyal_ritika_hi", "en": "koyal_ritika_hi", "ta": "kavitha"}
    sarvam, koyal = _Engine("sarvam"), _Engine("koyal")
    koyal.update_options = lambda **o: setattr(koyal, "options", o)  # type: ignore[method-assign]
    router = SpeechRouter(
        sarvam=sarvam,  # type: ignore[arg-type]
        koyal=koyal,  # type: ignore[arg-type]
        initial=tts_options("hi", voices),
    )
    assert router.engine == "koyal" and koyal.options["voice"] == "koyal_ritika_hi"
    assert router.stream() == "koyal-stream"  # type: ignore[comparison-overlap]
    # Tamil has no Koyal voice here: Sarvam speaks it.
    router.update_options(**tts_options("ta", voices))
    assert router.engine == "sarvam" and sarvam.options["speaker"] == "kavitha"
    # English with the Hindi Koyal voice: back to Koyal, no language sent.
    router.update_options(**tts_options("en", voices))
    assert router.engine == "koyal" and koyal.options["locale"] == "en"
    assert "metrics_collected" in sarvam.handlers and "metrics_collected" in koyal.handlers
