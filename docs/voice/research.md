# Voice Tuning Lab: SDK & Documentation Research

- **Researched:** 2026-12-07
- **Branch:** `phase-voice-tuning`

## Environment & Key Inventory

| Key                                       | Status | Notes                                                                                                          |
| ----------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------- |
| `SARVAM_API_KEY`                          | SET    | Used for live Saaras STT and Bulbul TTS measurements                                                           |
| `GEMINI_API_KEY`                          | SET    | Active LLM provider (`ADVISOR_MODEL_PROVIDER=auto`)                                                            |
| `ANTHROPIC_API_KEY`                       | EMPTY  | Anthropic TTFT & live prompt caching cannot be measured live; code/caching support built and tested with mocks |
| `LIVEKIT_URL` / `KEY` / `SECRET`          | SET    | LiveKit Cloud (`India South` region observed in worker registration)                                           |
| `PLIVO_AUTH_ID` / `TOKEN` / `FROM_NUMBER` | SET    | Available for Koyal TTS and Plivo SIP measurements                                                             |

## Installed SDK Versions (`apps/voice-agent`)

- `livekit-agents`: `1.9.1`
- `livekit-plugins-sarvam`: `1.9.1`
- `livekit-plugins-anthropic`: `1.9.1`
- `livekit-plugins-silero`: `1.9.1`
- `livekit-plugins-turn-detector`: `1.9.1` (`MultilingualModel`)
- `livekit`: `1.2.1`
- `anthropic`: `1.17.0`
- `httpx`: `0.29.0`

## 1. LiveKit Agents (`1.9.1`) Turn Handling & Audio Pipeline

Verified against `livekit.agents.AgentSession` and `TurnHandlingOptions`:

- **Turn detection**: Supports `MultilingualModel` (`livekit.plugins.turn_detector.multilingual.MultilingualModel`, or `livekit.agents.inference.TurnDetector` in newer inference APIs), STT-native endpointing, or `"vad"` fallback.
- **Endpointing (`EndpointingOptions`)**: Supports `min_delay` (default ~0.5 s) and `max_delay` (default ~3.0–6.0 s). Lower `min_delay` reduces dead air after short answers; higher `max_delay` avoids cutting off slow/elderly speakers mid-thought.
- **Interruption (`InterruptionOptions`)**: Supports `mode="adaptive"` (distinguishes genuine barge-in from backchannels/noise), `min_duration`, `min_words`, and `resume_false_interruption=True` (resumes agent speech after a false interruption).
- **Preemptive generation (`PreemptiveGenerationOptions`)**: Supports `preemptive_generation=True` or `{"preemptive_tts": True}` to start LLM/TTS work on provisional transcripts before endpointing finalizes, discarding drafts if the final transcript changes.
- **Noise cancellation**:
  - **LiveKit Cloud**: Supports BVC / Krisp-style cloud noise cancellation (`livekit-plugins-noise-cancellation` when enabled on Cloud rooms).
  - **Self-hosted**: Cloud-only noise cancellation plugins do not run locally without LiveKit Cloud; self-hosted deployments rely on Silero VAD tuning (`min_speech_duration`, `activation_threshold`) and upstream WebRTC/SIP audio filtering (or local RNNoise/Krisp SDK licensing).

## 2. Sarvam AI (`livekit-plugins-sarvam==1.9.1`)

- **Speech-to-Text (`sarvam.STT`)**:
  - Models: `saaras:v4` (accepts `keyterms`, up to 50 terms / ~7 KB URL-encoded) and `saaras:v3` (streaming modes `Fast`, `Balanced`, `Accurate` on Sarvam's streaming API).
  - `mode`: `codemix` (Hindi-English mixed script) vs `transcribe` (native script).
  - `high_vad_sensitivity`: controls Sarvam server-side VAD aggressiveness (`False` reduces noise/keyterm hallucinations on phone lines).
  - `language="unknown"` enables per-utterance automatic language detection.
- **Text-to-Speech (`sarvam.TTS`)**:
  - Models: `bulbul:v3` (named speakers like `shubh`, `priya`, `roopa`) and `bulbul:v4-flash` (200+ style-tagged speakers like `roopa_hi_conversational`, `shubh_hi_customer`, `shubh_enhi_companion`; first audio typically < 250 ms).
  - Controls: `pace` (0.5–2.0), `pitch`, `temperature`, `speech_sample_rate` (8000 for narrowband telephony, 22050/24000 for wideband), `min_buffer_size` (default 50 chars), `max_chunk_length` (default 150 chars).
  - WebSocket streaming (`wss://api.sarvam.ai/text-to-speech/ws`) keeps chunks small and avoids per-sentence reconnect overhead when flushed only when needed.

## 3. Plivo Koyal (`koyal-v1`, ADR 0069)

- LiveKit plugin does not exist natively; implemented in `apps/voice-agent/eigen_voice/koyal.py` over Koyal's Realtime WebSocket (`24 kHz` PCM, pooled connection, `cancel` on barge-in) and `SpeechRouter` per reply.
- Measured first-audio latency: 0.05–0.30 s (vs ~1.4 s on Sarvam `bulbul:v3`).

## 4. LLM Streaming & Prompt Caching (Gemini & Anthropic)

- **Active local provider**: `GEMINI_API_KEY` is set (`gemini-3.5-flash-lite`). Reusing a persistent `httpx.AsyncClient` and setting `thinkingConfig: {"thinkingBudget": 0}` on Flash models eliminates connection-handshake and thinking-token overhead on live voice turns.
- **Anthropic (`anthropic==1.17.0` / `livekit-plugins-anthropic==1.9.1`)**: Prompt caching requires a static prefix (tools + system prompt) above the model's minimum token threshold (512–4,096 tokens depending on model) with `cache_control: {"type": "ephemeral"}`, cutting prefill TTFT by 50–85% on multi-turn calls. Cannot be measured live until `ANTHROPIC_API_KEY` is set.

## Sounding spoken, not read (9 December 2026)

Question from the owner: the Bulbul voice sounds real, yet the calls still sound like someone
reading. What do the best voice agents do?

- **Two kinds of voice agent.** _Speech-to-speech_ models (Gemini 3.8 Live native audio, OpenAI
  realtime) make the audio themselves, with breathing, laughs and emotion, and sound the most
  human. But they speak before any text exists, so our rule that every sentence passes the
  grounding check before it is spoken cannot hold, LiveKit's Google plugin does not expose
  affective dialog, and Hindi quality on 3.8 Live is not documented. We stay with the
  _cascade_ (speech to text, model, check, text to speech) and make each part sound spoken.
  Sources: [Gemini 3.8 Live guide](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/guides/gemini-3-8-live),
  [Live API capabilities](https://ai.google.dev/gemini-api/docs/live-api/capabilities).
- **Bulbul v4 Flash** has no SSML; rhythm comes from punctuation (comma short pause, "।" end,
  "!" emphasis, "…" hesitation used sparingly), short sentences, whole-sentence chunks ("a
  mid-sentence split breaks intonation"), `pace` 1.0 for conversational agents, Indic words in
  their own script and English words in Latin letters, and the `_enhi_` personas for
  Hindi-English mixed text. Sarvam's own picks for Hindi sales: `aparna_hi_customer` (female),
  `shubh_hi_customer` (male). Sources: [Bulbul v4 best practices](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/best-practices),
  [Sarvam voices](https://docs.sarvam.ai/api/api-guides-tutorials/text-to-speech/voices),
  [Bulbul v4 Flash launch](https://www.sarvam.ai/blogs/bulbul-v4-flash).
- **Writing for the ear** (vendor guides): contractions, spoken joining words, fillers in small
  doses (a sales agent lighter than "2–4 per turn"), and pauses that come with the filler.
  Prompt-only control of fillers and backchannels is unreliable (2026 audit), so we keep the
  rules few and listen to real calls. Sources: [LiveKit](https://livekit.com/blog/prompting-voice-agents-to-sound-more-realistic),
  [Vapi](https://docs.vapi.ai/prompting-guide), [Rime](https://docs.rime.ai/docs/prompting),
  [arXiv 2610.11015](https://arxiv.org/abs/2610.11015).
- **Other voices** (ElevenLabs v3 Conversational, Cartesia Sonic 3.5 with Hinglish voices) are
  candidates for a blind listening test; no independent Hindi benchmark exists, and both need
  new accounts. Sources: [ElevenLabs India](https://elevenlabs.io/blog/powering-indian-voice-agent-infrastructure),
  [Cartesia Hindi](https://cartesia.ai/hindi).
