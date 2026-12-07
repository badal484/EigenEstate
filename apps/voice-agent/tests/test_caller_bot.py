from __future__ import annotations

import array
import math

from eigen_voice.caller_bot import detect_speech_bounds, measure_caller_latency_ms


def _tone(ms: int, rate: int = 16000, amp: int = 10000) -> bytes:
    n = int(rate * ms / 1000)
    return array.array(
        "h", (int(amp * math.sin(2.0 * math.pi * 500.0 * i / rate)) for i in range(n))
    ).tobytes()


def _silence(ms: int, rate: int = 16000) -> bytes:
    return b"\x00\x00" * int(rate * ms / 1000)


def test_detect_speech_bounds_from_audio_envelope() -> None:
    # 100 ms silence, 300 ms tone, 200 ms silence
    pcm = _silence(100) + _tone(300) + _silence(200)
    bounds = detect_speech_bounds(pcm, 16000)
    assert bounds.first_audible_ms == 100
    assert bounds.last_audible_ms == 400
    assert bounds.peak_dbfs > -20.0


def test_measure_caller_latency_ms() -> None:
    caller_pcm = _tone(400) + _silence(100)  # last audible at 400 ms
    agent_pcm = _silence(360) + _tone(300)  # first audible at 360 ms
    # Caller starts at 1000 ms (ends at 1400 ms); agent rx starts at 1500 ms (starts at 1860 ms)
    latency = measure_caller_latency_ms(caller_pcm, 16000, 1000.0, agent_pcm, 16000, 1500.0)
    assert latency == 460
