from __future__ import annotations

import array
import math

from eigen_voice.phone_sim import PhoneLineConfig, pcm_from_wav, simulate_phone_line, wav_from_pcm


def _sine_pcm(freq_hz: float, duration_ms: int, rate: int = 16000, amp: int = 12000) -> bytes:
    n = int(rate * duration_ms / 1000)
    samples = array.array(
        "h",
        (int(amp * math.sin(2.0 * math.pi * freq_hz * i / rate)) for i in range(n)),
    )
    return samples.tobytes()


def test_wav_roundtrip() -> None:
    pcm = _sine_pcm(600.0, 200, rate=16000)
    wav = wav_from_pcm(pcm, 16000)
    out_pcm, out_rate = pcm_from_wav(wav)
    assert out_rate == 16000
    assert out_pcm == pcm


def test_phone_line_downsamples_to_8khz_with_noise_and_loss() -> None:
    pcm = _sine_pcm(800.0, 400, rate=24000)
    out = simulate_phone_line(
        pcm,
        24000,
        PhoneLineConfig(sample_rate=8000, packet_loss_pct=5.0, jitter_ms=20, snr_db=10.0, seed=7),
    )
    # 400 ms at 8000 Hz = 3200 samples = 6400 bytes
    assert 6000 <= len(out) <= 6800
    arr = array.array("h")
    arr.frombytes(out)
    assert max(abs(x) for x in arr) > 500
