"""Measure live provider stage latencies (STT, LLM TTFT, TTS TTFA, Grounding) and write baseline.

Run with:
  cd apps/voice-agent && uv run --env-file ../../.env python -m eigen_voice.measure_baseline
"""

from __future__ import annotations

import asyncio
import json
import os
import statistics
import time
from pathlib import Path
from typing import Any

import httpx

from .koyal import KoyalTTS
from .model import GeminiModel, TextDelta
from .phone_sim import PhoneLineConfig, pcm_from_wav, simulate_phone_line, wav_from_pcm

_BASELINE_PATH = Path(__file__).resolve().parents[3] / "docs" / "voice" / "baseline.json"


def _percentile(values: list[float], pct: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    idx = min(len(s) - 1, max(0, int(round((pct / 100.0) * (len(s) - 1)))))
    return round(s[idx], 1)


async def measure_gemini_ttft(api_key: str, model_name: str, runs: int = 5) -> dict[str, Any]:
    """Measure Gemini SSE time-to-first-token (TTFT) from India."""
    model = GeminiModel(model_name, api_key, 150)
    prompts = [
        "Hi, do you have a 2 BHK in Baner?",
        "What is the starting price for Riverside Greens?",
        "Can I book a site visit on Saturday at 11 AM?",
        "Do you have anything ready to move?",
        "Is it RERA registered?",
    ]
    ttfts: list[float] = []
    totals: list[float] = []
    for i in range(runs):
        t0 = time.perf_counter()
        first_at: float | None = None
        async for ev in model.stream(
            "You are a helpful Indian real estate voice advisor. Reply in 1 short sentence.",
            [{"role": "user", "content": [{"type": "text", "text": prompts[i % len(prompts)]}]}],
            [],
            120,
        ):
            if isinstance(ev, TextDelta) and first_at is None and ev.text.strip():
                first_at = time.perf_counter()
        end = time.perf_counter()
        if first_at is not None:
            ttfts.append((first_at - t0) * 1000.0)
        totals.append((end - t0) * 1000.0)
    return {
        "model": model_name,
        "runs": runs,
        "ttft_p50_ms": _percentile(ttfts, 50),
        "ttft_p90_ms": _percentile(ttfts, 90),
        "ttft_p95_ms": _percentile(ttfts, 95),
        "total_p50_ms": _percentile(totals, 50),
    }


async def measure_sarvam_tts(
    api_key: str, voice: str, model: str, locale: str, texts: list[str]
) -> dict[str, Any]:
    """Measure Sarvam REST TTS latency on short conversational sentences."""
    latencies: list[float] = []
    last_wav: bytes | None = None
    async with httpx.AsyncClient(timeout=15.0) as client:
        for text in texts:
            t0 = time.perf_counter()
            r = await client.post(
                "https://api.sarvam.ai/text-to-speech",
                headers={"api-subscription-key": api_key, "Content-Type": "application/json"},
                json={
                    "text": text,
                    "target_language_code": locale,
                    "model": model,
                    "speaker": voice,
                    "speech_sample_rate": 16000,
                    "output_audio_codec": "wav",
                },
            )
            r.raise_for_status()
            dt = (time.perf_counter() - t0) * 1000.0
            latencies.append(dt)
            import base64

            audios = r.json().get("audios") or []
            if audios:
                last_wav = base64.b64decode(audios[0])
    return {
        "provider": f"sarvam/{model}/{voice}",
        "runs": len(texts),
        "p50_ms": _percentile(latencies, 50),
        "p90_ms": _percentile(latencies, 90),
        "p95_ms": _percentile(latencies, 95),
        "sample_wav": last_wav,
    }


async def measure_koyal_ttfa(
    auth_id: str, auth_token: str, voice: str, texts: list[str]
) -> dict[str, Any]:
    """Measure Plivo Koyal Realtime WebSocket time-to-first-audio."""
    tts = KoyalTTS(auth_id=auth_id, auth_token=auth_token, voice=voice, locale="en")
    ttfas: list[float] = []
    try:
        for text in texts:
            t0 = time.perf_counter()
            stream = tts.synthesize(text)
            async for _chunk in stream:
                ttfas.append((time.perf_counter() - t0) * 1000.0)
                break
            await stream.aclose()
    finally:
        await tts.aclose()
    return {
        "provider": f"koyal/{voice}",
        "runs": len(texts),
        "ttfa_p50_ms": _percentile(ttfas, 50),
        "ttfa_p90_ms": _percentile(ttfas, 90),
        "ttfa_p95_ms": _percentile(ttfas, 95),
    }


async def measure_sarvam_stt(
    api_key: str, wav_bytes: bytes, model: str, mode: str
) -> dict[str, Any]:
    """Measure Sarvam REST STT latency and transcript on clean & 8 kHz SNR 10 dB audio."""
    pcm, rate = pcm_from_wav(wav_bytes)
    noisy_pcm = simulate_phone_line(
        pcm, rate, PhoneLineConfig(sample_rate=8000, packet_loss_pct=2.0, jitter_ms=20, snr_db=10.0)
    )
    noisy_wav = wav_from_pcm(noisy_pcm, 8000)
    results: dict[str, Any] = {"model": model, "mode": mode}
    async with httpx.AsyncClient(timeout=20.0) as client:
        for label, audio in (("clean_16k", wav_bytes), ("phone_8k_snr10", noisy_wav)):
            t0 = time.perf_counter()
            r = await client.post(
                "https://api.sarvam.ai/speech-to-text",
                headers={"api-subscription-key": api_key},
                data={"model": model, "mode": mode, "language_code": "unknown"},
                files={"file": ("sample.wav", audio, "audio/wav")},
            )
            dt = (time.perf_counter() - t0) * 1000.0
            if r.status_code == 200:
                body = r.json()
                results[label] = {
                    "ms": round(dt, 1),
                    "transcript": body.get("transcript", ""),
                    "language": body.get("language_code"),
                }
            else:
                results[label] = {"ms": round(dt, 1), "error": f"{r.status_code}: {r.text[:120]}"}
    return results


async def main() -> None:
    sarvam_key = os.environ.get("SARVAM_API_KEY", "")
    gemini_key = os.environ.get("GEMINI_API_KEY", "")
    anthropic_key = os.environ.get("ANTHROPIC_API_KEY", "")
    plivo_id = os.environ.get("PLIVO_AUTH_ID", "")
    plivo_token = os.environ.get("PLIVO_AUTH_TOKEN", "")
    gemini_model = os.environ.get("ADVISOR_MODEL", "")
    if not gemini_model.startswith("gemini-"):
        gemini_model = "gemini-2.5-flash-lite"

    report: dict[str, Any] = {
        "keys": {
            "sarvam": bool(sarvam_key),
            "gemini": bool(gemini_key),
            "anthropic": bool(anthropic_key),
            "plivo": bool(plivo_id and plivo_token),
        },
        "measurements": {},
    }

    if gemini_key:
        report["measurements"]["gemini"] = await measure_gemini_ttft(gemini_key, gemini_model)

    sample_texts = [
        "Hi, I can help you with 2 BHK options in Baner.",
        "Sure, Riverside Greens starts around seventy-three lakh.",
        "Would Saturday morning at eleven work for a visit?",
    ]
    sample_wav: bytes | None = None
    if sarvam_key:
        v4 = await measure_sarvam_tts(
            sarvam_key, "roopa_en_conversational", "bulbul:v4-flash", "en-IN", sample_texts
        )
        sample_wav = v4.pop("sample_wav", None)
        report["measurements"]["sarvam_tts_v4"] = v4

        v3 = await measure_sarvam_tts(sarvam_key, "shubh", "bulbul:v3", "hi-IN", sample_texts)
        v3.pop("sample_wav", None)
        report["measurements"]["sarvam_tts_v3"] = v3

        if sample_wav:
            report["measurements"]["sarvam_stt_v4"] = await measure_sarvam_stt(
                sarvam_key, sample_wav, "saaras:v4", "codemix"
            )
            report["measurements"]["sarvam_stt_v3_codemix"] = await measure_sarvam_stt(
                sarvam_key, sample_wav, "saaras:v3", "codemix"
            )
            report["measurements"]["sarvam_stt_v3_transcribe"] = await measure_sarvam_stt(
                sarvam_key, sample_wav, "saaras:v3", "transcribe"
            )

    if plivo_id and plivo_token:
        report["measurements"]["koyal_tts"] = await measure_koyal_ttfa(
            plivo_id, plivo_token, "koyal_ritika_hi", sample_texts
        )

    await asyncio.to_thread(
        _BASELINE_PATH.write_text, json.dumps(report, indent=2, ensure_ascii=False) + "\n", "utf-8"
    )
    print(json.dumps(report, indent=2, ensure_ascii=False))
    if "gemini" in report["measurements"] and "koyal_tts" in report["measurements"]:
        g_p50 = report["measurements"]["gemini"]["ttft_p50_ms"] or 0.0
        k_p50 = report["measurements"]["koyal_tts"]["ttfa_p50_ms"] or 0.0
        est = round(statistics.fmean([g_p50 + k_p50]), 1)
        print(f"Estimated pipeline p50 (LLM TTFT + Koyal TTFA): {est} ms")


if __name__ == "__main__":
    asyncio.run(main())
