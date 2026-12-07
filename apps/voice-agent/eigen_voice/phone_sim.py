"""Phone-line simulation for voice testing (pure Python, no external audio libs required).

Simulates an Indian PSTN / SIP call path:
- 8 kHz narrowband resampling with a 300-3400 Hz telephony bandpass filter
- Packet loss (20 ms frames dropped/concealed) and jitter (frame delay/reordering)
- Additive background noise (babble/traffic/TV) at target SNR (20, 10, 5 dB)
"""

from __future__ import annotations

import array
import io
import math
import random
import wave
from dataclasses import dataclass


@dataclass(frozen=True)
class PhoneLineConfig:
    sample_rate: int = 8000
    packet_loss_pct: float = 0.0
    jitter_ms: int = 0
    snr_db: float | None = None
    seed: int = 42


def pcm_from_wav(wav_bytes: bytes) -> tuple[bytes, int]:
    """Extract 16-bit mono PCM bytes and sample rate from WAV bytes."""
    with wave.open(io.BytesIO(wav_bytes), "rb") as w:
        if w.getsampwidth() != 2 or w.getnchannels() != 1:
            raise ValueError("expected 16-bit mono WAV")
        return w.readframes(w.getnframes()), w.getframerate()


def wav_from_pcm(pcm: bytes, sample_rate: int) -> bytes:
    """Wrap 16-bit mono PCM bytes in a WAV container."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(pcm)
    return buf.getvalue()


def _resample_linear(samples: list[float], src_rate: int, dst_rate: int) -> list[float]:
    if src_rate == dst_rate or not samples:
        return list(samples)
    ratio = src_rate / dst_rate
    out_len = max(1, int(round(len(samples) / ratio)))
    out: list[float] = []
    n = len(samples)
    for i in range(out_len):
        pos = i * ratio
        idx = int(pos)
        frac = pos - idx
        s0 = samples[min(idx, n - 1)]
        s1 = samples[min(idx + 1, n - 1)]
        out.append(s0 + (s1 - s0) * frac)
    return out


def _bandpass_300_3400(samples: list[float], sample_rate: int) -> list[float]:
    """Simple 1-pole high-pass (~300 Hz) + low-pass (~3400 Hz) telephony filter."""
    if not samples:
        return []
    dt = 1.0 / sample_rate
    rc_hp = 1.0 / (2.0 * math.pi * 300.0)
    alpha_hp = rc_hp / (rc_hp + dt)
    rc_lp = 1.0 / (2.0 * math.pi * 3400.0)
    alpha_lp = dt / (rc_lp + dt)

    hp_out: list[float] = [0.0] * len(samples)
    prev_x = samples[0]
    prev_y = 0.0
    for i, x in enumerate(samples):
        y = alpha_hp * (prev_y + x - prev_x)
        hp_out[i] = y
        prev_x = x
        prev_y = y

    lp_out: list[float] = [0.0] * len(samples)
    prev_lp = hp_out[0]
    for i, x in enumerate(hp_out):
        y = prev_lp + alpha_lp * (x - prev_lp)
        lp_out[i] = y
        prev_lp = y
    return lp_out


def _rms(samples: list[float]) -> float:
    if not samples:
        return 0.0
    return math.sqrt(sum(s * s for s in samples) / len(samples))


def simulate_phone_line(pcm: bytes, src_rate: int, cfg: PhoneLineConfig) -> bytes:
    """Apply narrowband filtering, packet loss, jitter, and SNR noise to 16-bit mono PCM."""
    arr = array.array("h")
    arr.frombytes(pcm)
    samples = [float(x) for x in arr]
    if not samples:
        return b""

    resampled = _resample_linear(samples, src_rate, cfg.sample_rate)
    filtered = _bandpass_300_3400(resampled, cfg.sample_rate)

    rng = random.Random(cfg.seed)
    frame_len = max(1, int(cfg.sample_rate * 0.02))  # 20 ms RTP frames
    frames = [filtered[i : i + frame_len] for i in range(0, len(filtered), frame_len)]

    # Packet loss with simple comfort-noise / attenuation concealment
    concealed: list[list[float]] = []
    for frame in frames:
        if cfg.packet_loss_pct > 0 and rng.random() * 100.0 < cfg.packet_loss_pct:
            concealed.append([0.0] * len(frame))
        else:
            concealed.append(frame)

    # Jitter: occasional 1-frame swap or micro-gap
    if cfg.jitter_ms > 0 and len(concealed) > 2:
        swap_prob = min(0.5, cfg.jitter_ms / 200.0)
        i = 0
        while i < len(concealed) - 1:
            if rng.random() < swap_prob:
                concealed[i], concealed[i + 1] = concealed[i + 1], concealed[i]
                i += 2
            else:
                i += 1

    out = [s for frame in concealed for s in frame]

    # Additive colored background noise at target SNR (dB)
    if cfg.snr_db is not None:
        sig_rms = _rms(out)
        if sig_rms > 0:
            noise_rms = sig_rms / (10.0 ** (cfg.snr_db / 20.0))
            # Low-pass filtered noise approximates traffic/room rumble better than white noise
            raw_noise = [rng.gauss(0.0, 1.0) for _ in out]
            colored: list[float] = []
            acc = 0.0
            for n in raw_noise:
                acc = 0.7 * acc + 0.3 * n
                colored.append(acc)
            cur_rms = _rms(colored) or 1.0
            scale = noise_rms / cur_rms
            out = [s + n * scale for s, n in zip(out, colored, strict=True)]

    clamped = array.array("h", (max(-32768, min(32767, int(round(s)))) for s in out))
    return clamped.tobytes()
