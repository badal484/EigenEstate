# Voice Tuning Lab: Baseline Measurements

- **Date:** 2026-12-07
- **Branch:** `phase-voice-tuning`
- **Targets (tool-free phone turns):** caller-side `p50 <= 800 ms`, `p95 <= 1,300 ms`; tool turns: natural acknowledgement `<= 600 ms`.

## What Could and Could Not Be Measured

- **Measured live with `.env` keys:**
  - Sarvam STT (`saaras:v4`, `saaras:v3` codemix & transcribe)
  - Sarvam TTS (`bulbul:v4-flash` and `bulbul:v3`)
  - Plivo Koyal TTS (`koyal-v1` Realtime WebSocket)
  - Gemini LLM (`gemini-2.5-flash-lite` SSE streaming)
  - LiveKit Cloud (`India South` region)
- **Could not be measured live:**
  - **Anthropic** (`ANTHROPIC_API_KEY` is empty in `.env`)
  - **Plivo PSTN SIP round-trip** (requires a live destination test number configured for automated calls)

## Live Provider Baseline (`measure_baseline.py`)

| Stage / Provider                                         | p50 (ms) | p90 (ms) | p95 (ms) | Notes                        |
| -------------------------------------------------------- | -------: | -------: | -------: | ---------------------------- |
| Gemini `gemini-2.5-flash-lite` TTFT                      |  1,032.2 |  1,436.1 |  1,436.1 | 5 runs from India (REST SSE) |
| Sarvam TTS `bulbul:v4-flash` (`roopa_en_conversational`) |    598.3 |    895.2 |    895.2 | REST WAV synthesis           |
| Sarvam TTS `bulbul:v3` (`shubh`)                         |    841.7 |  1,083.6 |  1,083.6 | REST WAV synthesis           |
| Plivo Koyal `koyal_ritika_hi` TTFA                       |    324.2 |    401.9 |    401.9 | Realtime WebSocket           |
| Sarvam STT `saaras:v4` (`codemix`, clean 16 kHz)         |    376.5 |        — |        — | Accurate transcript          |
| Sarvam STT `saaras:v4` (`codemix`, 8 kHz SNR 10 dB)      |    259.0 |        — |        — | Accurate transcript          |
| Sarvam STT `saaras:v3` (`codemix`, clean 16 kHz)         |    746.9 |        — |        — | Accurate transcript          |
| Sarvam STT `saaras:v3` (`codemix`, 8 kHz SNR 10 dB)      |    178.1 |        — |        — | Accurate transcript          |
| Sarvam STT `saaras:v3` (`transcribe`, 8 kHz SNR 10 dB)   |  1,272.4 |        — |        — | Accurate transcript          |

## Observed Call-Transcript Baseline (from live `phase-fix-qa` call)

- **Endpointing + Turn detection:** ~500–550 ms default (`min_delay=0.5`, Silero VAD `0.15s / 0.6`)
- **Agent-side reply start (from transcript):** `1,107 ms` – `2,604 ms` (p50 ~`1,273 ms`, p95 ~`2,554 ms`)
- **Estimated caller-side total (including endpointing + network):** **p50 ~1,400–1,600 ms**, **p95 ~2,600+ ms** — **above** our `800 ms` / `1,300 ms` targets.

## Corpus & Harness Added

- **Caller-side audio envelope harness:** `apps/voice-agent/eigen_voice/caller_bot.py`
- **Phone-line simulator (8 kHz, packet loss, jitter, SNR 20/10/5 dB):** `apps/voice-agent/eigen_voice/phone_sim.py`
- **155-utterance synthetic corpus across 7 languages & 14 categories:** `apps/voice-agent/eigen_voice/corpus.py` (plus auto-discovery for `fixtures/voice-corpus/consented-real/`)
- **Per-stage Voice Health metrics (`p50 / p90 / p95`, per language & per provider):** `packages/db`, `apps/api/src/routes/voice/manage.ts`, `apps/web/src/pages/voice/VoiceHealthPage.tsx`
