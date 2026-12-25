"""Voice agent worker: `uv run python -m eigen_voice.main dev` (or `start` in production).

Joins each call's LiveKit room. Room metadata gives only the call id (outgoing and browser
calls); an incoming phone call's room has none, so the dialled and calling numbers come from
the SIP participant and the API matches the company. Everything else comes from the API.
"""

from __future__ import annotations

import asyncio
import contextlib
import importlib
import logging
import os
import sys
import tempfile
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from livekit import api, rtc
from livekit.agents import AgentServer, AgentSession, JobContext, JobProcess, cli, room_io

from .agent import AdvisorAgent, CallRuntime, typed_line
from .brain import CallBrain
from .config import Settings, load_settings
from .fake_speech import FakeTTS
from .gateway import GatewayError, HttpGateway, StartInfo
from .koyal import SAMPLE_RATE, KoyalTTS, SpeechRouter
from .lifecycle import CallLifecycle, report_end
from .metadata import MetadataError, parse_call_id
from .model import (
    GatewayFakeModel,
    GeminiModel,
    LiveKitAnthropicModel,
    ModelClient,
    gateway_only_llm,
)
from .noise import build_filter, load_plugin
from .overlap import install_backchannel_guard
from .recorder import CallRecorder
from .rescue import SpeechRescue
from .speech import STT_MODEL, is_koyal_voice, stt_language, tts_options, uses_koyal
from .transfer import LiveKitTransferer

log = logging.getLogger("eigen_voice")
SIP_KIND = rtc.ParticipantKind.PARTICIPANT_KIND_SIP
ANSWER_WAIT_S = 70.0


def prewarm(proc: JobProcess) -> None:
    from livekit.plugins import silero

    # Phone lines carry hiss, breathing and room noise: at 0.35 these started "speech" that
    # speech-to-text wrote as words ("Press", "Request", "Koi media" on the 10 Dec call).
    # 0.5 (Silero's default) and 0.12 s of speech keep clicks and noise out; the caller's
    # last silence of 0.5 s ends their speech (the turn rules below decide the rest).
    proc.userdata["vad"] = silero.VAD.load(
        activation_threshold=0.5,
        min_speech_duration=0.12,
        min_silence_duration=0.5,
    )
    load_plugin()  # load the caller audio filter before a call, not during its first seconds
    # Imports that otherwise happen in a call's first second and stop the audio loop for
    # 0.2 to 0.8 s each (10 Dec logs): the speech plugin, the turn model's download helper
    # and the HTTP client's async backend.
    for module in (
        "livekit.plugins.sarvam",
        "livekit.agents.beta",
        "huggingface_hub.file_download",
        "anyio._backends._asyncio",
    ):
        with contextlib.suppress(Exception):
            importlib.import_module(module)


# One process stays warm so a call never waits for a new one to start (dev default is 0).
server = AgentServer(setup_fnc=prewarm, num_idle_processes=1)


async def _wait_answered(
    p: rtc.RemoteParticipant, still_here: Callable[[], bool] = lambda: True
) -> bool:
    """An outgoing phone call: wait until the person picks up, or until the phone side left
    the room (the ring time ran out or the call was cancelled: its status never changes then)."""
    if p.kind != SIP_KIND:
        return True
    deadline = time.monotonic() + ANSWER_WAIT_S
    while time.monotonic() < deadline:
        if not still_here():
            return False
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
    if start.model.provider == "gemini" and settings.gemini_api_key:
        name = settings.voice_gemini_model or start.model.name
        return GeminiModel(name, settings.gemini_api_key, start.model.maxTokens)
    return GatewayFakeModel(gateway)


# LiveKit's turn model must be imported when the worker starts: importing it registers its
# inference runner, and a runner registered later (inside a call) has no executor, so every
# end-of-turn prediction failed and the agent fell back to slower guessing.
try:
    from livekit.plugins.turn_detector.multilingual import MultilingualModel
except Exception as _turn_error:  # noqa: BLE001 - the call still works on pauses
    MultilingualModel = None  # type: ignore[assignment,misc]
    log.warning("turn detector unavailable (%s); using pauses", _turn_error)


def turn_detection() -> Any:
    """LiveKit's turn model; without its files (`pnpm voice:download-files`), pauses decide."""
    if MultilingualModel is None:
        return "vad"
    try:
        return MultilingualModel()
    except Exception as e:
        log.warning("turn detector off (%s); using pauses (pnpm voice:download-files)", e)
        return "vad"


def endpointing_delays(locale: str) -> tuple[float, float]:
    """(min_delay, max_delay) in seconds: the caller's silence before the agent answers."""
    # Unsure turns wait at most 1.2 s (was 2.0): 11 Dec call b75fd18c, "Bhavani is not here, I
    # don't know who this is", a 1.4 s pause, more words, and the caller hung up unanswered.
    # A sure turn waits 0.8 s (was 0.5): 11-14 Dec, 1 reply in 4 was cut off by a caller still
    # talking ("Koramangala and Jayanagar." "Got it." "JP Nagar first phase."; owner, 16 Dec:
    # "buyer is telling something and the AI also starts"). docs/voice/experiments.md #63.
    return (0.8, 1.2) if locale in ("en", "hi") else (0.8, 1.6)


#: Dynamic waits start here and learn upward from each caller's own pauses (mid-sentence pauses
#: and replies the caller talked over), never past max_delay. A fixed 0.5 s cut off 1 reply in 4
#: (11-14 Dec), which is why fixed stays at 0.8 s; dynamic is off until measured (#74).
DYNAMIC_FLOOR_S = 0.5


def endpointing_options(locale: str, mode: str) -> dict[str, Any]:
    """LiveKit endpointing: today's fixed wait, or the dynamic one (VOICE_ENDPOINTING=dynamic)."""
    low, high = endpointing_delays(locale)
    if mode == "dynamic":
        return {"mode": "dynamic", "min_delay": DYNAMIC_FLOOR_S, "max_delay": high, "alpha": 0.9}
    return {"mode": "fixed", "min_delay": low, "max_delay": high}


def interruption_mode(mode: str) -> dict[str, Any]:
    """Only an explicit VOICE_INTERRUPTION names a mode; "auto" lets LiveKit choose (#73)."""
    return {"mode": mode} if mode in ("vad", "adaptive") else {}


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
        # One language per call, never "unknown" (stt_language explains the 10 Dec test).
        # Omit keyterms here: saaras:v4 with keyterms hallucinates them (e.g. "Baner.") on noise.
        language=stt_language(start.locale),
        model=STT_MODEL,
        mode="codemix",
        api_key=settings.sarvam_api_key,
        keyterms=None,
        high_vad_sensitivity=True,
    )
    koyal = uses_koyal(start.speech.voices) and bool(
        settings.plivo_auth_id and settings.plivo_auth_token
    )
    if uses_koyal(start.speech.voices) and not koyal:
        log.warning("a Koyal voice is chosen but PLIVO_AUTH_ID/TOKEN are not set; using Sarvam")
    first = tts_options(start.locale, start.speech.voices, start.speech.speed, koyal=koyal)
    sarvam_first = tts_options(start.locale, start.speech.voices, start.speech.speed, koyal=False)
    # One sample rate for both engines, so the router can switch between them mid-call.
    sarvam_tts = sarvam.TTS(
        **sarvam_first,
        api_key=settings.sarvam_api_key,
        speech_sample_rate=SAMPLE_RATE,
        min_buffer_size=30,
        max_chunk_length=150,
    )
    if not koyal:
        return stt, sarvam_tts, False
    koyal_tts = KoyalTTS(
        auth_id=settings.plivo_auth_id,
        auth_token=settings.plivo_auth_token,
        voice=next(v for v in start.speech.voices.values() if is_koyal_voice(v)),
        locale=start.locale,
    )
    return stt, SpeechRouter(sarvam=sarvam_tts, koyal=koyal_tts, initial=first), False


@server.rtc_session(agent_name=load_settings().agent_name)
async def entrypoint(ctx: JobContext) -> None:
    settings = load_settings()
    gateway = HttpGateway(settings.api_url, settings.service_token)
    lifecycle = CallLifecycle(ctx, gateway)
    await ctx.connect()

    try:
        call_id = parse_call_id(ctx.job.metadata) or parse_call_id(ctx.room.metadata)
    except MetadataError:
        log.error("room metadata holds more than a call id; refusing the call")
        ctx.shutdown("bad metadata")
        return

    participant = await ctx.wait_for_participant()
    answered_at = time.monotonic()
    try:
        if call_id:
            if not await _wait_answered(
                participant, lambda: participant.identity in ctx.room.remote_participants
            ):
                log.info("outgoing call was not answered")
                ctx.shutdown("not answered")
                return
            # Timing of the first seconds (10 Dec: the greeting was heard ~9 s after pick-up).
            answered_at = time.monotonic()
            log.info("call answered (phone status active)")
            start = await gateway.start(call_id)
            log.info("gateway start took %d ms", (time.monotonic() - answered_at) * 1000)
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
    model = build_model(start, gateway, settings)
    warm: Any = getattr(model, "warm", None)
    prepare: Any = getattr(model, "prepare_cache", None)

    async def get_ready() -> None:
        if warm is not None:
            await warm()  # connect to the model before the first turn
        if prepare is not None:
            # Store the instructions once while the phone rings (cheaper requests all call).
            ttl = (start.limits.maxCallMinutes + 3) * 60
            await prepare(start.system, start.tools, ttl)

    if warm is not None or prepare is not None:
        warm_task = asyncio.create_task(get_ready())
        warm_task.add_done_callback(lambda _t: None)
    brain = CallBrain(
        start,
        gateway,
        model,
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
        screen_hold_s=settings.screen_hold_s,
        rescue=(
            SpeechRescue(settings.sarvam_api_key, stt_language(start.locale))
            if not text_mode and settings.sarvam_api_key
            else None
        ),
        hearing_check=settings.hearing_check,
    )
    rt.started = answered_at
    brain.head_start_on = settings.head_start and not text_mode
    rt.wait_for_hello = (
        settings.wait_for_hello and bool(call_id) and participant.kind == SIP_KIND and not text_mode
    )

    session_kwargs: dict[str, Any] = {
        "tts": tts,
        "llm": gateway_only_llm(),
        "user_away_timeout": None,  # our own silence rules (SilenceTracker)
    }
    if not text_mode:
        # Silence before the agent answers once the turn model says the caller is done
        # (min) or is unsure (max). The 8 Dec cut-offs at 0.45 s came while the turn model
        # was failing (fixed since); 0.9 s made every answer feel late (owner, 10 Dec call:
        # "too slow, not like real"). docs/voice/experiments.md #33.
        session_kwargs.update(
            stt=stt,
            vad=ctx.proc.userdata.get("vad"),
            turn_handling={
                "turn_detection": turn_detection(),
                "endpointing": endpointing_options(start.locale, settings.endpointing),
                # No speculative replies: our turn engine records the caller's words, runs
                # tools and asks the model as soon as it is called, so every speculative try
                # became a real turn (10 Dec call: "Yes. Koi media." then "Yes. Koi media.
                # Yes." sent as three turns, notes saved twice, a reply lost for 10 s).
                "preemptive_generation": {"enabled": False},
                # Barge-in, but not on "जी", "hmm", "achha" said while listening: the agent
                # stopped at every sound once the adaptive detector's quota ran out (8 Dec).
                # At least 0.5 s and two words is a real interruption (was 0.8 s: on 13-14 Dec
                # recordings the advisor talked on for 2 s, often 6 s, after the caller began;
                # owner, 16 Dec; listening sounds are dropped by the backchannel guard anyway);
                # if the caller then says nothing for 1.5 s, the agent carries on where it
                # stopped. docs/voice/experiments.md #12, #63.
                "interruption": {
                    "enabled": True,
                    "min_duration": 0.5,
                    "min_words": 2,
                    "resume_false_interruption": True,
                    "false_interruption_timeout": 1.5,
                    **interruption_mode(settings.interruption_mode),
                },
            },
        )
    session: AgentSession = AgentSession(**session_kwargs)
    rt.attach(session, ctx.room, participant.identity)

    lifecycle.watch(session)
    lifecycle.before_close(report_end(rt, brain))
    release: Any = getattr(model, "release", None)
    if release is not None:
        lifecycle.before_close(release)  # the stored instructions go when the call does

    await session.start(
        agent=AdvisorAgent(rt),
        room=ctx.room,
        room_options=room_io.RoomOptions(
            # Clean the caller's audio first: background voices and noise otherwise reach
            # speech-to-text as words (docs/voice/experiments.md #19).
            audio_input=False
            if text_mode
            else room_io.AudioInputOptions(
                noise_cancellation=build_filter(
                    settings.noise_filter, phone=participant.kind == SIP_KIND
                )
            ),
            text_input=room_io.TextInputOptions(text_input_cb=typed_line),
            audio_output=True,
            text_output=True,
            participant_identity=participant.identity,
        ),
    )
    if not text_mode:
        # "Yes yes" while the advisor speaks never stops it (eigen_voice.overlap).
        install_backchannel_guard(session, rt.backchannel_dropped)
    rt.spawn(rt.watch_timers())


def already_running(lock: Path, pid: int) -> int | None:
    """The pid of another live agent that holds `lock`, else None (and `lock` now holds `pid`).

    10 Dec: an agent whose terminal tab was closed kept running old code, and LiveKit shared the
    calls between the old and the new agent, so some test calls behaved as before the fixes.
    """
    try:
        other = int(lock.read_text().strip())
    except (OSError, ValueError):
        other = 0
    if other and other != pid:
        try:
            os.kill(other, 0)
            return other
        except ProcessLookupError:
            pass
        except PermissionError:
            return other
    lock.write_text(str(pid))
    return None


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    if "dev" in sys.argv[1:]:
        lock = Path(tempfile.gettempdir()) / f"eigen-voice-{load_settings().agent_name}.pid"
        other = already_running(lock, os.getpid())
        if other:
            log.error(
                "another voice agent (pid %d) is already running on this machine; stop it first "
                "(kill %d), or calls are shared between old and new code",
                other,
                other,
            )
            raise SystemExit(1)
    cli.run_app(server)


if __name__ == "__main__":
    main()
