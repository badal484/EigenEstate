"""Voice agent worker: `uv run python -m eigen_voice.main dev` (or `start` in production).

Joins each call's LiveKit room. Room metadata gives only the call id (outgoing and browser
calls); an incoming phone call's room has none, so the dialled and calling numbers come from
the SIP participant and the API matches the company. Everything else comes from the API.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import time
from collections.abc import Awaitable, Callable
from typing import Any

from livekit import api, rtc
from livekit.agents import AgentServer, AgentSession, JobContext, JobProcess, cli, room_io

from .agent import AdvisorAgent, CallRuntime, typed_line
from .brain import CallBrain
from .config import Settings, load_settings
from .fake_speech import FakeTTS
from .gateway import GatewayError, HttpGateway, StartInfo
from .metadata import MetadataError, parse_call_id
from .model import GatewayFakeModel, LiveKitAnthropicModel, ModelClient, gateway_only_llm
from .recorder import CallRecorder
from .speech import to_sarvam, voice_for
from .transfer import LiveKitTransferer

log = logging.getLogger("eigen_voice")
SIP_KIND = rtc.ParticipantKind.PARTICIPANT_KIND_SIP
ANSWER_WAIT_S = 70.0


def prewarm(proc: JobProcess) -> None:
    from livekit.plugins import silero

    proc.userdata["vad"] = silero.VAD.load()


server = AgentServer(setup_fnc=prewarm)


async def _wait_answered(p: rtc.RemoteParticipant) -> bool:
    """An outgoing phone call: wait until the person picks up."""
    if p.kind != SIP_KIND:
        return True
    deadline = time.monotonic() + ANSWER_WAIT_S
    while time.monotonic() < deadline:
        status = p.attributes.get("sip.callStatus", "active")
        if status == "active":
            return True
        if status in ("hangup", "automation"):
            return False
        await asyncio.sleep(0.2)
    return False


def build_model(start: StartInfo, gateway: HttpGateway, settings: Settings) -> ModelClient:
    if start.model.provider == "anthropic" and settings.anthropic_api_key:
        return LiveKitAnthropicModel(
            start.model.name, settings.anthropic_api_key, start.model.maxTokens
        )
    return GatewayFakeModel(gateway)


def build_speech(start: StartInfo, settings: Settings) -> tuple[Any, Any, bool]:
    """(stt, tts, text_mode). Without Sarvam keys the call runs in text mode."""
    if (
        start.mode == "BROWSER_TEXT"
        or start.speech.provider != "sarvam"
        or not (settings.sarvam_api_key)
    ):
        return None, FakeTTS(), True
    from livekit.plugins import sarvam

    stt = sarvam.STT(
        # "unknown" lets Saaras detect the language on every utterance, code-mixed included.
        language="unknown",
        model="saaras:v3",
        mode="codemix",
        api_key=settings.sarvam_api_key,
        keyterms=[p["term"] for p in start.pronunciations if p.get("term")][:50] or None,
    )
    tts = sarvam.TTS(
        target_language_code=to_sarvam(start.locale),
        speaker=voice_for(start.locale, start.speech.voices),
        api_key=settings.sarvam_api_key,
    )
    return stt, tts, False


@server.rtc_session(agent_name=load_settings().agent_name)
async def entrypoint(ctx: JobContext) -> None:
    settings = load_settings()
    gateway = HttpGateway(settings.api_url, settings.service_token)
    # LiveKit runs shutdown callbacks concurrently; ours must run in order: report the end of
    # the call through the gateway first, then close the gateway.
    before_close: list[Callable[[], Awaitable[None]]] = []

    async def shutdown_in_order() -> None:
        for step in before_close:
            with contextlib.suppress(Exception):
                await step()
        await gateway.aclose()

    ctx.add_shutdown_callback(shutdown_in_order)
    await ctx.connect()

    try:
        call_id = parse_call_id(ctx.job.metadata) or parse_call_id(ctx.room.metadata)
    except MetadataError:
        log.error("room metadata holds more than a call id; refusing the call")
        ctx.shutdown("bad metadata")
        return

    participant = await ctx.wait_for_participant()
    try:
        if call_id:
            if not await _wait_answered(participant):
                log.info("outgoing call was not answered")
                ctx.shutdown("not answered")
                return
            start = await gateway.start(call_id)
        else:
            attrs = participant.attributes
            start = await gateway.inbound(
                ctx.room.name,
                attrs.get("sip.trunkPhoneNumber", ""),
                attrs.get("sip.phoneNumber") or None,
                attrs.get("sip.callID") or None,
            )
    except GatewayError as exc:
        # Unknown number, ended call or a bad token: hang up without saying anything.
        log.warning("voice gateway refused the call (%s)", exc.status)
        with contextlib.suppress(Exception):
            await ctx.delete_room()
        ctx.shutdown("refused")
        return

    if not start.enabled:
        with contextlib.suppress(Exception):
            await gateway.end("FAILED", "VOICE_OFF")
        with contextlib.suppress(Exception):
            await ctx.delete_room()
        ctx.shutdown("voice advisor is off")
        return

    stt, tts, text_mode = build_speech(start, settings)
    brain = CallBrain(
        start,
        gateway,
        build_model(start, gateway, settings),
        model_timeout_s=settings.model_timeout_s,
        can_dial=bool(settings.sip_outbound_trunk_id),
    )
    transferer = (
        LiveKitTransferer(
            ctx.api,
            livekit_url=settings.livekit_url,
            api_key=settings.livekit_api_key,
            api_secret=settings.livekit_api_secret,
            trunk_id=settings.sip_outbound_trunk_id,
            caller_room=ctx.room.name,
            tts=tts,
        )
        if brain.can_dial
        else None
    )
    recorder = (
        CallRecorder(time.time(), start.limits.maxCallMinutes * 60 + 60)
        if start.recording and not start.testMode and not text_mode
        else None
    )

    async def hang_up(leave_only: bool) -> None:
        if not leave_only:
            with contextlib.suppress(Exception):
                await ctx.api.room.delete_room(api.DeleteRoomRequest(room=ctx.room.name))
        ctx.shutdown("call over")

    rt = CallRuntime(
        brain,
        gateway,
        text_mode=text_mode,
        transferer=transferer,
        hang_up=hang_up,
        recorder=recorder,
    )

    session_kwargs: dict[str, Any] = {
        "tts": tts,
        "llm": gateway_only_llm(),
        "user_away_timeout": None,  # our own silence rules (SilenceTracker)
    }
    if not text_mode:
        from livekit.plugins.turn_detector.multilingual import MultilingualModel

        session_kwargs.update(
            stt=stt,
            vad=ctx.proc.userdata.get("vad"),
            turn_handling={
                "turn_detection": MultilingualModel(),
                # Barge-in: the caller can interrupt; the agent stops at once.
                "interruption": {"enabled": True},
            },
        )
    session: AgentSession = AgentSession(**session_kwargs)
    rt.attach(session, ctx.room)

    @session.on("close")
    def _on_close(_ev: object) -> None:
        # The caller left (or the session failed): end the job, so on_shutdown reports the end
        # of the call and the after-call summary is written.
        ctx.shutdown("session closed")

    async def on_shutdown() -> None:
        # The caller hung up or the call dropped: the end is still reported, so the after-call
        # summary is saved. Not after a warm transfer (the call goes on without the agent).
        if not rt.transferred and not brain.ended:
            await rt.upload_recording()
            with contextlib.suppress(Exception):
                await brain.finish(
                    "COMPLETED",
                    None,
                    stt_seconds=rt.stt_seconds,
                    tts_characters=rt.tts_characters,
                )

    before_close.append(on_shutdown)

    await session.start(
        agent=AdvisorAgent(rt),
        room=ctx.room,
        room_options=room_io.RoomOptions(
            audio_input=not text_mode,
            text_input=room_io.TextInputOptions(text_input_cb=typed_line),
            audio_output=True,
            text_output=True,
            participant_identity=participant.identity,
        ),
    )
    rt.spawn(rt.watch_timers())


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    cli.run_app(server)


if __name__ == "__main__":
    main()
