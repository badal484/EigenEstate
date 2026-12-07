"""Plivo Koyal text-to-speech for LiveKit (ADR 0069), and the router that picks Koyal or Sarvam.

Koyal's Realtime API is one WebSocket (wss://api.plivo.com/v1/Account/{id}/TTS/Realtime, HTTP
basic auth with the Plivo auth id and token). Each reply segment is a "context": text messages
(`{"type": "text", "context_id", "text", "finish"}`, the first one carrying the voice, language,
pace and audio format), then a finishing message. Audio comes back as binary frames
`[2-byte little-endian length of the context id][context id][16-bit PCM]`, and a JSON `done` (or
`error`) message ends the context. The same request shape is used by Plivo's own Pipecat service.

Only the speech engine changes here: every sentence has already passed the gateway check before
it reaches this code, exactly as with Sarvam.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from dataclasses import dataclass, replace
from typing import Any

import aiohttp
from livekit.agents import (
    DEFAULT_API_CONNECT_OPTIONS,
    APIConnectionError,
    APIConnectOptions,
    APIStatusError,
    tts,
    utils,
)

from .speech import KOYAL_MODEL, KOYAL_VOICES, from_stt_language, is_koyal_voice, koyal_language

log = logging.getLogger("eigen.voice.koyal")

KOYAL_API = "https://api.plivo.com"
KOYAL_WS = "wss://api.plivo.com"
#: Koyal accepts a pace from 0.7 to 1.2.
PACE_MIN, PACE_MAX = 0.7, 1.2
SAMPLE_RATE = 24000


@dataclass
class KoyalOptions:
    voice: str  # our name, e.g. "koyal_ritika_hi"
    locale: str  # the call language ("en", "hi" ...)
    pace: float = 1.0


def _fields(opts: KoyalOptions) -> dict[str, Any]:
    fields: dict[str, Any] = {
        "model_id": KOYAL_MODEL,
        "voice_id": KOYAL_VOICES[opts.voice][0],
        "pace": min(PACE_MAX, max(PACE_MIN, opts.pace)),
        "output_format": {"container": "raw", "encoding": "pcm_s16le", "sample_rate": SAMPLE_RATE},
    }
    language = koyal_language(opts.voice, opts.locale)
    if language:
        fields["language"] = language
    return fields


def split_audio_frame(data: bytes) -> tuple[str, bytes]:
    """A Realtime binary frame -> (context id, PCM audio)."""
    start = 2 + int.from_bytes(data[:2], "little")
    return data[2:start].decode(), data[start:]


class KoyalTTS(tts.TTS):
    def __init__(
        self,
        *,
        auth_id: str,
        auth_token: str,
        voice: str,
        locale: str,
        pace: float = 1.0,
        api_url: str = KOYAL_API,
        ws_url: str = KOYAL_WS,
    ) -> None:
        if not is_koyal_voice(voice):
            raise ValueError(f"not a Koyal voice: {voice}")
        super().__init__(
            capabilities=tts.TTSCapabilities(streaming=True),
            sample_rate=SAMPLE_RATE,
            num_channels=1,
        )
        self._auth_id = auth_id
        self._auth = aiohttp.encode_basic_auth(auth_id, auth_token)  # type: ignore[attr-defined]
        self._opts = KoyalOptions(voice=voice, locale=locale, pace=pace)
        self._api_url = api_url.rstrip("/")
        self._ws_url = ws_url.rstrip("/")
        self._session: aiohttp.ClientSession | None = None
        self._pool = utils.ConnectionPool[aiohttp.ClientWebSocketResponse](
            connect_cb=self._connect_ws,
            close_cb=self._close_ws,
            max_session_duration=300,
            mark_refreshed_on_get=True,
        )

    @property
    def model(self) -> str:
        return KOYAL_MODEL

    @property
    def provider(self) -> str:
        return "plivo-koyal"

    def _http(self) -> aiohttp.ClientSession:
        if self._session is None or self._session.closed:
            self._session = aiohttp.ClientSession()
        return self._session

    async def _connect_ws(self, seconds: float) -> aiohttp.ClientWebSocketResponse:
        # The pool passes its time limit for the connection.
        url = f"{self._ws_url}/v1/Account/{self._auth_id}/TTS/Realtime"
        async with asyncio.timeout(seconds):
            return await self._http().ws_connect(url, headers={"Authorization": self._auth})

    async def _close_ws(self, ws: aiohttp.ClientWebSocketResponse) -> None:
        with contextlib.suppress(Exception):
            await ws.close()

    def update_options(
        self, *, voice: str | None = None, locale: str | None = None, pace: float | None = None
    ) -> None:
        if voice is not None:
            if not is_koyal_voice(voice):
                raise ValueError(f"not a Koyal voice: {voice}")
            self._opts.voice = voice
        if locale is not None:
            self._opts.locale = locale
        if pace is not None:
            self._opts.pace = pace

    def synthesize(
        self, text: str, *, conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS
    ) -> KoyalChunkedStream:
        return KoyalChunkedStream(tts=self, input_text=text, conn_options=conn_options)

    def stream(
        self, *, conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS
    ) -> KoyalStream:
        return KoyalStream(tts=self, conn_options=conn_options)

    def prewarm(self) -> None:
        self._pool.prewarm()

    async def aclose(self) -> None:
        await self._pool.aclose()
        if self._session is not None:
            await self._session.close()


class KoyalChunkedStream(tts.ChunkedStream):
    """One text at once through the Batch API (fixed phrases)."""

    def __init__(self, *, tts: KoyalTTS, input_text: str, conn_options: APIConnectOptions) -> None:
        super().__init__(tts=tts, input_text=input_text, conn_options=conn_options)
        self._koyal = tts
        self._opts = replace(tts._opts)

    async def _run(self, output_emitter: tts.AudioEmitter) -> None:
        k = self._koyal
        output_emitter.initialize(
            request_id=utils.shortuuid(),
            sample_rate=SAMPLE_RATE,
            num_channels=1,
            mime_type="audio/pcm",
        )
        try:
            async with k._http().post(
                f"{k._api_url}/v1/Account/{k._auth_id}/TTS/",
                headers={"Authorization": k._auth},
                json={"text": self.input_text, **_fields(self._opts)},
                timeout=aiohttp.ClientTimeout(total=self._conn_options.timeout + 10),
            ) as res:
                if res.status >= 400:
                    raise APIStatusError(
                        "Koyal refused the request", status_code=res.status, body=None
                    )
                async for chunk in res.content.iter_chunked(4096):
                    output_emitter.push(chunk)
        except aiohttp.ClientError as e:
            raise APIConnectionError(f"Koyal request failed: {e}") from e
        output_emitter.flush()


class KoyalStream(tts.SynthesizeStream):
    """Streamed text through the Realtime API: one context per segment (text up to a flush)."""

    def __init__(self, *, tts: KoyalTTS, conn_options: APIConnectOptions) -> None:
        super().__init__(tts=tts, conn_options=conn_options)
        self._koyal = tts
        self._opts = replace(tts._opts)

    async def _run(self, output_emitter: tts.AudioEmitter) -> None:
        output_emitter.initialize(
            request_id=utils.shortuuid(),
            sample_rate=SAMPLE_RATE,
            num_channels=1,
            mime_type="audio/pcm",
            stream=True,
        )
        segments = utils.aio.Chan[utils.aio.Chan[str]]()

        async def split_input() -> None:
            current: utils.aio.Chan[str] | None = None
            async for item in self._input_ch:
                if isinstance(item, str):
                    if not item.strip() and current is None:
                        continue
                    if current is None:
                        current = utils.aio.Chan[str]()
                        segments.send_nowait(current)
                    current.send_nowait(item)
                elif current is not None:  # a flush ends the segment
                    current.close()
                    current = None
            if current is not None:
                current.close()
            segments.close()

        async def speak_segments() -> None:
            async with self._koyal._pool.connection(timeout=self._conn_options.timeout) as ws:
                async for segment in segments:
                    await self._speak_segment(ws, segment, output_emitter)

        tasks = [asyncio.create_task(split_input()), asyncio.create_task(speak_segments())]
        try:
            await asyncio.gather(*tasks)
        except (APIStatusError, APIConnectionError):
            raise
        except Exception as e:
            raise APIConnectionError(f"Koyal stream failed: {e}") from e
        finally:
            await utils.aio.gracefully_cancel(*tasks)
            output_emitter.end_input()

    async def _speak_segment(
        self,
        ws: aiohttp.ClientWebSocketResponse,
        segment: utils.aio.Chan[str],
        output_emitter: tts.AudioEmitter,
    ) -> None:
        context_id = utils.shortuuid()
        receiving: asyncio.Task[None] | None = None
        finished = False

        async def receive() -> None:
            async for msg in ws:
                if msg.type == aiohttp.WSMsgType.BINARY:
                    cid, audio = split_audio_frame(msg.data)
                    if cid == context_id and audio:
                        output_emitter.push(audio)
                elif msg.type == aiohttp.WSMsgType.TEXT:
                    event = json.loads(msg.data)
                    if event.get("context_id") not in (context_id, None):
                        continue  # a late message from an interrupted context
                    if event.get("type") == "done":
                        return
                    if event.get("type") == "error":
                        raise APIStatusError(
                            f"Koyal error {event.get('code')}: {event.get('message')}",
                            status_code=400,
                            body=None,
                        )
                    if event.get("type") == "warning":
                        log.warning("koyal warning %s", event.get("code"))
                elif msg.type in (aiohttp.WSMsgType.CLOSED, aiohttp.WSMsgType.ERROR):
                    raise APIConnectionError("Koyal connection closed")
            raise APIConnectionError("Koyal connection closed")

        try:
            async for text in segment:
                message: dict[str, Any] = {
                    "type": "text",
                    "context_id": context_id,
                    "text": text,
                    "finish": False,
                }
                if receiving is None:
                    message |= _fields(self._opts)
                await ws.send_str(json.dumps(message))
                if receiving is None:
                    output_emitter.start_segment(segment_id=context_id)
                    receiving = asyncio.create_task(receive())
            if receiving is None:
                return
            await ws.send_str(
                json.dumps({"type": "text", "context_id": context_id, "finish": True})
            )
            await receiving
            finished = True
            output_emitter.end_segment()
        finally:
            if receiving is not None and not finished:
                # Interrupted: stop Koyal speaking this context; the connection stays usable.
                receiving.cancel()
                with contextlib.suppress(BaseException):
                    await receiving
                with contextlib.suppress(Exception):
                    await ws.send_str(json.dumps({"type": "cancel", "context_id": context_id}))


class SpeechRouter(tts.TTS):
    """Sarvam or Koyal, chosen by the voice (the voice name decides the engine, ADR 0069).

    `update_options` takes the same options as Sarvam (`tts_options` in speech.py), so the agent
    changes language and voice the same way whichever engine speaks. A new reply uses the engine
    of the voice chosen last.
    """

    def __init__(self, *, sarvam: tts.TTS | None, koyal: KoyalTTS, initial: dict[str, Any]) -> None:
        super().__init__(
            capabilities=tts.TTSCapabilities(streaming=True),
            sample_rate=SAMPLE_RATE,
            num_channels=1,
        )
        self._sarvam = sarvam
        self._koyal = koyal
        self._current: tts.TTS = koyal
        for engine in (sarvam, koyal):
            if engine is not None:
                engine.on("metrics_collected", self._forward_metrics)
                engine.on("error", self._forward_error)
        self.update_options(**initial)

    def _forward_metrics(self, *args: Any, **kwargs: Any) -> None:
        self.emit("metrics_collected", *args, **kwargs)

    def _forward_error(self, *args: Any, **kwargs: Any) -> None:
        self.emit("error", *args, **kwargs)

    @property
    def model(self) -> str:
        return self._current.model

    @property
    def provider(self) -> str:
        return self._current.provider

    @property
    def engine(self) -> str:
        return "koyal" if self._current is self._koyal else "sarvam"

    def update_options(self, **options: Any) -> None:
        speaker = str(options.get("speaker", ""))
        locale = from_stt_language(options.get("target_language_code")) or "en"
        pace = options.get("pace")
        if is_koyal_voice(speaker) or self._sarvam is None:
            if is_koyal_voice(speaker):
                self._koyal.update_options(voice=speaker, locale=locale, pace=pace)
            self._current = self._koyal
            return
        update = getattr(self._sarvam, "update_options", None)
        if update is not None:
            update(**options)
        self._current = self._sarvam

    def synthesize(
        self, text: str, *, conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS
    ) -> tts.ChunkedStream:
        return self._current.synthesize(text, conn_options=conn_options)

    def stream(
        self, *, conn_options: APIConnectOptions = DEFAULT_API_CONNECT_OPTIONS
    ) -> tts.SynthesizeStream:
        return self._current.stream(conn_options=conn_options)

    def prewarm(self) -> None:
        self._current.prewarm()

    async def aclose(self) -> None:
        for engine in (self._sarvam, self._koyal):
            if engine is not None:
                await engine.aclose()
