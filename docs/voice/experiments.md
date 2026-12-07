# Voice Tuning Lab: Speed Experiments

- **Date:** 2026-12-07
- **Branch:** `phase-voice-tuning`
- **Targets:** tool-free phone turns `p50 <= 800 ms`, `p95 <= 1,300 ms`; tool turns natural ack `<= 600 ms`.

## Experiment Log

| # | Change | Before | After | Kept? | Notes |
| --- | --- | --- | --- | --- | --- |
| 1 | **India region & warm connections** (`LiveKit India South`, pooled Koyal WS, persistent `httpx.AsyncClient` in `GeminiModel`) | Gemini TTFT p50 `1,032.2 ms`, p95 `1,436.1 ms` | Gemini TTFT p50 `738.1 ms`, p95 `870.6 ms` (with Exp 5) | **Kept** | Eliminates per-turn TCP/TLS handshake (~200–400 ms on p95) |
| 2 | **Sarvam STT `saaras:v4` vs `saaras:v3` (`codemix` vs `transcribe`)** + `high_vad_sensitivity=False` | `saaras:v3 transcribe` 8 kHz: `1,272.4 ms` (and `saaras:v4` noise hallucinations) | `saaras:v4 codemix` 8 kHz: `244.4–259.0 ms`, `high_vad_sensitivity=False` + Silero `0.15s / 0.6` | **Kept** | `saaras:v4 codemix` keeps `keyterms` support while `high_vad_sensitivity=False` + tighter Silero VAD stops noise/echo hallucinations |
| 3 | **Turn-taking & Endpointing** (`min_delay: 0.35`, `max_delay: 2.5` EN/HI, `3.0` regional) + `mode="adaptive"` + `resume_false_interruption=True` | Default `0.55 s` pause + `interruption={"enabled": True}` | `min_delay=0.35 s` (-200 ms/turn), adaptive interruption + `false_interruption_timeout=1.5` | **Kept** | Self-hosted alternative: `min_duration=0.2` + backchannel text filter without LiveKit Cloud adaptive audio model (zero extra cloud cost) |
| 4 | **Preemptive generation** (`preemptive_generation=True` in `AgentSession`) | Waited for final endpointing before LLM start | LLM starts on provisional transcript, discards draft on change | **Kept** | Saves ~150–250 ms overlap on clear turns |
| 5 | **Gemini `thinkingBudget: 0` on Flash voice turns** (`model.py`) | Gemini `gemini-2.5-flash-lite` p50 `1,032.2 ms`, p95 `1,436.1 ms` | `p50 = 738.1 ms` (-28.5%), `p95 = 870.6 ms` (-39.4%) | **Kept** | Thinking tokens are unnecessary for 1–2 sentence conversational turns |
| 6 | **Clause-level streaming + smaller TTS buffer** (`SentenceBuffer(clause_split=True)`, `min_buffer_size=25`, `max_chunk_length=150`) | Full first sentence buffered; `min_buffer_size=50` | First clause >= 28 chars flushes immediately; `min_buffer_size=25` | **Kept** | Cuts TTS wait on multi-clause first sentences |
| 7 | **Fixed-phrase WAV cache** (`PhraseCache` in `phrase_cache.py`) | Every fixed phrase synthesized on demand | Cached per `(voice, locale)` on disk & in memory (0 ms TTS) | **Kept** | Instant playback for greetings, fillers, apologies, goodbyes |
| 8 | **Tool ack <= 600 ms** (`FILLER_AFTER_S = 0.55` / `FILLER_AFTER_MS = 550`) | `1,200 ms` before acknowledgement | `550 ms` (within `600 ms` target) | **Kept** | Never repeats the same filler twice in a row |
| 9 | **Anthropic fast tier + prompt caching** (`LiveKitAnthropicModel` `caching="ephemeral"`) | Code already sets `caching="ephemeral"` | Not measured live (`ANTHROPIC_API_KEY` empty in `.env`) | **Kept (code)** | Ready to measure once `ANTHROPIC_API_KEY` is added |
