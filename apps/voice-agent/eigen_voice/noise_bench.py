"""Background-noise bench: does LiveKit's phone background-voice cancellation help the advisor hear?

Builds synthetic phone clips (a caller line from Sarvam TTS at 8 kHz, mixed with people talking
nearby, a TV or traffic), sends each one through a real LiveKit Cloud room and reads it back twice
at the same time: as heard today (no filter) and through BVCTelephony. Both versions go to Sarvam
speech-to-text (the model the agent uses); we compare word error rate, words "heard" in clips where
the caller says nothing, and how much the background is turned down.

All speech is synthetic and fictional. Costs a few rupees (Sarvam TTS/STT and LiveKit minutes).

  cd apps/voice-agent && uv run --env-file ../../.env python -m eigen_voice.noise_bench
"""

from __future__ import annotations

import asyncio
import base64
import os
import re
import time
import uuid
from dataclasses import dataclass, field

import httpx
import numpy as np

from .phone_sim import pcm_from_wav, wav_from_pcm
from .speech import STT_MODEL

LABELS = ("today", "noise", "voices")  # no filter, noise filter, background-voice filter
RATE = 8000  # phone audio
OUT_RATE = 16000  # what the agent's speech-to-text receives
FRAME = RATE // 100  # 10 ms

CALLER_LINES = (
    "I am looking for a three BHK flat in Whitefield under two crore.",
    "Can you send me the brochure on WhatsApp please?",
    "What is the possession date for this project?",
    "Is there a site visit possible this Sunday morning?",
)
BACKGROUND_LINES = (
    "Today the weather in the city will be cloudy with light rain in the evening.",
    "Arre beta, khana thanda ho raha hai, jaldi aao na.",
    "The match will start at seven thirty, the team looks very strong this year.",
    "Kal market jaana hai, sabzi aur doodh bhi lena hai.",
)
BACKGROUND_SPEAKERS = ("shubh", "ritu", "aditya", "neha")


@dataclass(frozen=True)
class Scene:
    name: str
    caller: bool
    voices_db: float | None  # people/TV talking, relative to the caller (None: none)
    noise_db: float | None  # broadband noise (traffic/fan), relative to the caller


SCENES = (
    Scene("people talking nearby", True, -6.0, None),
    Scene("tv and fan", True, -9.0, -15.0),
    Scene("traffic", True, None, -5.0),
    Scene("people talking, caller silent", False, -6.0, None),
    Scene("traffic, caller silent", False, None, -5.0),
)


@dataclass
class Clip:
    scene: Scene
    text: str
    audio: np.ndarray
    heard: dict[str, np.ndarray] = field(default_factory=dict)


def _rms_db(x: np.ndarray) -> float:
    return float(20 * np.log10(np.sqrt(np.mean(np.square(x))) + 1e-9))


def _scaled(x: np.ndarray, target_db: float) -> np.ndarray:
    return x * (10 ** ((target_db - _rms_db(x)) / 20))


def _far(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Make a voice sound across the room: reverberation (about 0.6 s) and fewer high tones."""
    n = int(0.6 * RATE)
    ir = rng.standard_normal(n) * np.exp(-6.9 * np.arange(n) / n)
    ir[0] = 3.0
    wet = np.convolve(x, ir)[: len(x)]
    return np.convolve(wet, np.ones(3) / 3, mode="same")


def _brown(n: int, rng: np.random.Generator) -> np.ndarray:
    b = np.cumsum(rng.standard_normal(n))
    b -= np.convolve(b, np.ones(400) / 400, mode="same")  # keep it from drifting
    return b


def _traffic(n: int, rng: np.random.Generator) -> np.ndarray:
    t = np.arange(n) / RATE
    rumble = _brown(n, rng)
    horn = np.zeros(n)
    for start in rng.uniform(0, max(0.1, n / RATE - 0.6), size=2):
        s, e = int(start * RATE), int((start + 0.4) * RATE)
        horn[s:e] = np.sin(2 * np.pi * 420 * t[s:e]) + 0.5 * np.sin(2 * np.pi * 840 * t[s:e])
    return _scaled(rumble, -20) + _scaled(horn, -26)


async def _tts(client: httpx.AsyncClient, key: str, text: str, speaker: str) -> np.ndarray:
    r = await client.post(
        "https://api.sarvam.ai/text-to-speech",
        headers={"api-subscription-key": key, "Content-Type": "application/json"},
        json={
            "text": text,
            "target_language_code": "en-IN" if speaker == "priya" else "hi-IN",
            "model": "bulbul:v3",
            "speaker": speaker,
            "speech_sample_rate": RATE,
        },
    )
    r.raise_for_status()
    pcm, rate = pcm_from_wav(base64.b64decode(r.json()["audios"][0]))
    assert rate == RATE
    return np.frombuffer(pcm, dtype=np.int16).astype(np.float64) / 32768.0


async def build_clips(client: httpx.AsyncClient, key: str) -> list[Clip]:
    rng = np.random.default_rng(7)
    callers = [await _tts(client, key, line, "priya") for line in CALLER_LINES]
    talk = [
        await _tts(client, key, line, spk)
        for line, spk in zip(BACKGROUND_LINES, BACKGROUND_SPEAKERS, strict=True)
    ]
    pad = np.zeros(int(0.6 * RATE))
    clips: list[Clip] = []
    for scene in SCENES:
        lines = list(zip(CALLER_LINES, callers, strict=True)) if scene.caller else [("", None)] * 2
        for i, (text, voice) in enumerate(lines):
            speech = _scaled(voice, -20) if voice is not None else np.zeros(int(3.5 * RATE))
            body = np.concatenate([pad, speech, pad])
            mix = body.copy()
            if scene.voices_db is not None:
                a, b = talk[i % 4], talk[(i + 1) % 4]
                bg = np.concatenate([a, b * 0.8])
                bg = _far(np.resize(bg, len(body)), rng)
                mix += _scaled(bg, -20 + scene.voices_db)
            if scene.noise_db is not None:
                noise = (
                    _traffic(len(body), rng)
                    if scene.name.startswith("traffic")
                    else _brown(len(body), rng)
                )
                mix += _scaled(noise, -20 + scene.noise_db)
            clips.append(Clip(scene, text, np.clip(mix, -0.99, 0.99)))
    return clips


async def pass_through_livekit(clips: list[Clip]) -> None:
    """Publish every clip into a LiveKit room; read it back plain and with BVCTelephony."""
    from livekit import api, rtc
    from livekit.plugins import noise_cancellation

    url, key, secret = (
        os.environ["LIVEKIT_URL"],
        os.environ["LIVEKIT_API_KEY"],
        os.environ["LIVEKIT_API_SECRET"],
    )
    room_name = f"noise-bench-{uuid.uuid4().hex[:8]}"

    def token(identity: str) -> str:
        grants = api.VideoGrants(room_join=True, room=room_name)
        return api.AccessToken(key, secret).with_identity(identity).with_grants(grants).to_jwt()

    listener, speaker = rtc.Room(), rtc.Room()
    buffers: dict[str, list[np.ndarray]] = {label: [] for label in LABELS}
    ready = asyncio.Event()
    tasks: list[asyncio.Task[None]] = []

    async def read(stream: rtc.AudioStream, label: str) -> None:
        async for ev in stream:
            buffers[label].append(np.frombuffer(ev.frame.data, dtype=np.int16).copy())

    @listener.on("track_subscribed")
    def _on_track(track: rtc.Track, *_: object) -> None:
        if track.kind != rtc.TrackKind.KIND_AUDIO:
            return
        filters = {
            "today": None,
            "noise": noise_cancellation.NC(),
            "voices": noise_cancellation.BVCTelephony(),
        }
        for label, f in filters.items():
            kw = {"noise_cancellation": f} if f is not None else {}
            stream = rtc.AudioStream(track, sample_rate=OUT_RATE, num_channels=1, **kw)
            tasks.append(asyncio.create_task(read(stream, label)))
        ready.set()

    await listener.connect(url, token("bench-listener"))
    await speaker.connect(url, token("bench-caller"))
    source = rtc.AudioSource(RATE, 1)
    track = rtc.LocalAudioTrack.create_audio_track("caller", source)
    await speaker.local_participant.publish_track(
        track, rtc.TrackPublishOptions(source=rtc.TrackSource.SOURCE_MICROPHONE)
    )
    await asyncio.wait_for(ready.wait(), 15)

    async def send(x: np.ndarray) -> None:
        pcm = (x * 32767).astype(np.int16)
        for i in range(0, len(pcm) - FRAME + 1, FRAME):
            frame = rtc.AudioFrame(pcm[i : i + FRAME].tobytes(), RATE, 1, FRAME)
            await source.capture_frame(frame)

    await send(np.zeros(RATE))  # warm up the filter
    await asyncio.sleep(1.0)
    for clip in clips:
        for b in buffers.values():
            b.clear()
        await send(clip.audio)
        await asyncio.sleep(1.2)  # codec and filter delay
        for label, b in buffers.items():
            clip.heard[label] = np.concatenate(b).astype(np.float64) / 32768.0 if b else np.zeros(1)
    await speaker.disconnect()
    await listener.disconnect()
    for t in tasks:
        t.cancel()


async def _stt(client: httpx.AsyncClient, key: str, audio: np.ndarray) -> str:
    wav = wav_from_pcm((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes(), OUT_RATE)
    r = await client.post(
        "https://api.sarvam.ai/speech-to-text",
        headers={"api-subscription-key": key},
        data={"model": STT_MODEL, "mode": "codemix", "language_code": "unknown"},
        files={"file": ("clip.wav", wav, "audio/wav")},
    )
    r.raise_for_status()
    return str(r.json().get("transcript", ""))


NUMBERS: dict[str, str] = {"3": "three", "2": "two", "two": "two", "three": "three"}


def words(text: str) -> list[str]:
    toks = re.findall(r"[\w']+", text.lower().replace("bhk", " bhk "))
    return [NUMBERS.get(t) or t for t in toks]


def wer(ref: str, hyp: str) -> float:
    r, h = words(ref), words(hyp)
    if not r:
        return float(len(h))
    d = list(range(len(h) + 1))
    for i, rw in enumerate(r, 1):
        prev, d[0] = d[0], i
        for j, hw in enumerate(h, 1):
            prev, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, prev + (rw != hw))
    return d[len(h)] / len(r)


async def main() -> None:
    key = os.environ["SARVAM_API_KEY"]
    started = time.perf_counter()
    async with httpx.AsyncClient(timeout=30.0) as client:
        clips = await build_clips(client, key)
        print(f"built {len(clips)} clips; passing them through LiveKit ...")
        await pass_through_livekit(clips)
        heard = {
            (id(c), label): await _stt(client, key, c.heard[label])
            for c in clips
            for label in LABELS
        }
    print(f"done in {time.perf_counter() - started:.0f} s\n")
    for scene in SCENES:
        mine = [c for c in clips if c.scene is scene]
        print(f"## {scene.name}")
        for c in mine:
            if scene.caller:
                print(f"  said: {c.text}")
            for label in LABELS:
                t = heard[(id(c), label)]
                score = (
                    f"WER {wer(c.text, t):.0%}"
                    if scene.caller
                    else f"{len(words(t))} words, level {_rms_db(c.heard[label]):.0f} dB"
                )
                print(f"    {label:7} {score:24} {t!r}")
        for label in LABELS:
            if scene.caller:
                v = np.mean([wer(c.text, heard[(id(c), label)]) for c in mine])
                print(f"  -> {label}: average WER {v:.0%}")
            else:
                n = sum(len(words(heard[(id(c), label)])) for c in mine)
                print(f"  -> {label}: words heard with the caller silent: {n}")
        print()


if __name__ == "__main__":
    asyncio.run(main())
