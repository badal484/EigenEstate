"""Caller-side latency measurement and LiveKit / Plivo SIP test caller bot.

Measures latency from the END of the caller's last audible word to the START of the agent's
first audible word, directly from the transmitted and received audio waveforms.
"""

from __future__ import annotations

import array
import asyncio
import math
import time
from dataclasses import dataclass
from typing import Any

from .phone_sim import pcm_from_wav


@dataclass(frozen=True)
class SpeechBounds:
    first_audible_ms: int | None
    last_audible_ms: int | None
    peak_dbfs: float


def detect_speech_bounds(
    pcm: bytes,
    sample_rate: int,
    *,
    frame_ms: int = 20,
    threshold_dbfs: float = -42.0,
    min_active_frames: int = 2,
) -> SpeechBounds:
    """Find first and last audible speech timestamps (ms) from 16-bit mono PCM energy."""
    arr = array.array("h")
    arr.frombytes(pcm)
    if not arr:
        return SpeechBounds(None, None, -120.0)

    frame_samples = max(1, int(sample_rate * frame_ms / 1000))
    active_frames: list[int] = []
    peak_dbfs = -120.0

    for idx, start in enumerate(range(0, len(arr) - frame_samples + 1, frame_samples)):
        chunk = arr[start : start + frame_samples]
        rms = math.sqrt(sum(s * s for s in chunk) / frame_samples)
        dbfs = 20.0 * math.log10(rms / 32768.0) if rms > 0 else -120.0
        if dbfs > peak_dbfs:
            peak_dbfs = dbfs
        if dbfs >= threshold_dbfs:
            active_frames.append(idx)

    if len(active_frames) < min_active_frames:
        return SpeechBounds(None, None, peak_dbfs)

    first_ms = active_frames[0] * frame_ms
    last_ms = (active_frames[-1] + 1) * frame_ms
    return SpeechBounds(first_ms, last_ms, peak_dbfs)


def measure_caller_latency_ms(
    caller_pcm: bytes,
    caller_rate: int,
    caller_tx_start_ms: float,
    agent_rx_pcm: bytes,
    agent_rate: int,
    agent_rx_start_ms: float,
    *,
    threshold_dbfs: float = -42.0,
) -> int | None:
    """Caller-side latency (ms) from end of caller's last word to start of agent's first word."""
    c_bounds = detect_speech_bounds(caller_pcm, caller_rate, threshold_dbfs=threshold_dbfs)
    a_bounds = detect_speech_bounds(agent_rx_pcm, agent_rate, threshold_dbfs=threshold_dbfs)
    if c_bounds.last_audible_ms is None or a_bounds.first_audible_ms is None:
        return None
    caller_end = caller_tx_start_ms + c_bounds.last_audible_ms
    agent_start = agent_rx_start_ms + a_bounds.first_audible_ms
    return max(0, int(round(agent_start - caller_end)))


@dataclass(frozen=True)
class CallerTurnMeasurement:
    caller_side_ms: int | None
    caller_last_audible_ms: int | None
    agent_first_audible_ms: int | None
    agent_peak_dbfs: float


async def run_livekit_caller_turn(
    *,
    livekit_url: str,
    token: str,
    wav_bytes: bytes,
    listen_timeout_s: float = 12.0,
    silence_after_reply_s: float = 0.8,
) -> CallerTurnMeasurement:
    """Join a LiveKit room as a simulated caller, play one WAV, and measure audio latency."""
    from livekit import rtc

    caller_pcm, caller_rate = pcm_from_wav(wav_bytes)
    room = rtc.Room()
    rx_chunks: list[bytes] = []
    rx_rate = 24000
    rx_start_ms: float | None = None
    last_rx_voice_at: float | None = None
    agent_done = asyncio.Event()

    async def _consume(stream: rtc.AudioStream) -> None:
        nonlocal rx_rate, rx_start_ms, last_rx_voice_at
        async for event in stream:
            frame = event.frame
            rx_rate = frame.sample_rate
            now_ms = time.monotonic() * 1000.0
            if rx_start_ms is None:
                rx_start_ms = now_ms
            data = bytes(frame.data)
            rx_chunks.append(data)
            bounds = detect_speech_bounds(data, rx_rate, min_active_frames=1)
            if bounds.first_audible_ms is not None:
                last_rx_voice_at = time.monotonic()

    @room.on("track_subscribed")
    def _on_track(
        track: rtc.Track,
        _pub: rtc.RemoteTrackPublication,
        _participant: rtc.RemoteParticipant,
    ) -> None:
        if track.kind == rtc.TrackKind.KIND_AUDIO:
            asyncio.create_task(_consume(rtc.AudioStream(track, sample_rate=24000, num_channels=1)))

    await room.connect(livekit_url, token)
    try:
        source = rtc.AudioSource(caller_rate, 1)
        track = rtc.LocalAudioTrack.create_audio_track("caller-mic", source)
        await room.local_participant.publish_track(track)

        # Wait briefly for agent greeting to settle before speaking
        await asyncio.sleep(0.5)
        tx_start_ms = time.monotonic() * 1000.0
        frame_bytes = int(caller_rate * 0.02) * 2
        for i in range(0, len(caller_pcm), frame_bytes):
            chunk = caller_pcm[i : i + frame_bytes]
            if len(chunk) < frame_bytes:
                chunk = chunk + b"\x00" * (frame_bytes - len(chunk))
            samples_per_ch = len(chunk) // 2
            await source.capture_frame(rtc.AudioFrame(chunk, caller_rate, 1, samples_per_ch))
            await asyncio.sleep(0.02)

        # Wait for agent reply audio and trailing silence
        deadline = time.monotonic() + listen_timeout_s
        while time.monotonic() < deadline:
            if last_rx_voice_at is not None and (
                time.monotonic() - last_rx_voice_at >= silence_after_reply_s
            ):
                agent_done.set()
                break
            await asyncio.sleep(0.05)

        rx_pcm = b"".join(rx_chunks)
        c_bounds = detect_speech_bounds(caller_pcm, caller_rate)
        a_bounds = detect_speech_bounds(rx_pcm, rx_rate)
        latency = (
            measure_caller_latency_ms(
                caller_pcm, caller_rate, tx_start_ms, rx_pcm, rx_rate, rx_start_ms
            )
            if rx_start_ms is not None
            else None
        )
        return CallerTurnMeasurement(
            caller_side_ms=latency,
            caller_last_audible_ms=c_bounds.last_audible_ms,
            agent_first_audible_ms=a_bounds.first_audible_ms,
            agent_peak_dbfs=a_bounds.peak_dbfs,
        )
    finally:
        await room.disconnect()


async def dial_plivo_test_call(
    *,
    auth_id: str,
    auth_token: str,
    from_number: str,
    to_number: str,
    answer_url: str,
) -> dict[str, Any]:
    """Initiate a real PSTN test call via Plivo REST API when a test destination is configured."""
    import httpx

    url = f"https://api.plivo.com/v1/Account/{auth_id}/Call/"
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            url,
            auth=(auth_id, auth_token),
            json={
                "from": from_number,
                "to": to_number,
                "answer_url": answer_url,
                "answer_method": "POST",
            },
        )
        resp.raise_for_status()
        return dict(resp.json())
