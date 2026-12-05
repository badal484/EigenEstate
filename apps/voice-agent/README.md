# Voice agent (Python, LiveKit Agents)

The AI property advisor on phone calls and in the browser ("Talk to the advisor"). It hears
the caller (Sarvam speech-to-text), speaks (Sarvam Bulbul text-to-speech), takes turns naturally
(Silero voice activity detection + LiveKit's multilingual turn detector) and can be interrupted.

**It holds no business rules.** For every caller line it asks the API's voice gateway
(`/api/v1/internal/voice/...`) what to do; the prompts, tools, grounding check, consent,
redaction, language and handover rules are the same ones WhatsApp and web chat use (ADR 0033).

```
phone → Plivo → SIP trunk → LiveKit room (one per call) → this worker
                                                         ↕ service token + per-call token
                                                       API voice gateway (tools, checks, CRM)
```

## Rules this worker keeps

- Room metadata carries **only the call id**. Anything else there is refused
  (`eigen_voice/metadata.py`). The per-call token comes from the API with the service token.
- Every sentence is sent to the gateway's grounding check **before it is spoken**. A failed
  sentence makes the model try once more; a second failure gives the safe fallback and offers a
  person.
- The AI disclosure is always the first line and cannot be interrupted.
- Tools run only in the gateway. Test and browser calls never ring a real person.

## Files

| File | What it does |
| --- | --- |
| `eigen_voice/main.py` | Worker entry: joins rooms, finds the call, builds speech and model |
| `eigen_voice/agent.py` | LiveKit wiring: nodes, timers, keypad 0, recording, errors, hang-up |
| `eigen_voice/brain.py` | Turn engine: caller line → gateway → model → checked sentences |
| `eigen_voice/gateway.py` | HTTP client for the voice gateway |
| `eigen_voice/model.py` | Claude through LiveKit's Anthropic plugin, or the API's FAKE model |
| `eigen_voice/fake_speech.py` | FAKE speech-to-text and text-to-speech (tests, no keys) |
| `eigen_voice/silence.py` | Silence prompts and the maximum call length |
| `eigen_voice/fillers.py` | Fillers after 700 ms of tool time, never the same twice in a row |
| `eigen_voice/redaction.py` | Stops a caller reading out Aadhaar/card numbers; keeps them out of the live transcript |
| `eigen_voice/speech.py` | Pronunciation list, language codes and voices |
| `eigen_voice/transfer.py` | Warm transfer: dial, whisper, connect (25 seconds) |
| `eigen_voice/recorder.py` | Stereo call recording, discarded when the caller objects |

## Run it locally

```bash
cd apps/voice-agent
uv sync                                   # Python 3.12, pinned lockfile
uv run python -m eigen_voice.main download-files   # turn detector + VAD models, once
pnpm voice:livekit                        # from the repo root: LiveKit dev server
pnpm dev                                  # from the repo root: API, worker, web
uv run python -m eigen_voice.main dev     # this worker (reads ../../.env values from your shell)
```

Environment: `VOICE_API_URL`, `ADVISOR_SERVICE_TOKEN`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`,
`LIVEKIT_API_SECRET`, `LIVEKIT_AGENT_NAME`; optional `SARVAM_API_KEY` (real speech; without it
calls run in text mode), `ANTHROPIC_API_KEY` (real model; without it the API's FAKE model),
`LIVEKIT_SIP_OUTBOUND_TRUNK_ID` (warm transfers on phone calls).

## Checks

```bash
uv run ruff check . && uv run ruff format --check . && uv run pyright && uv run pytest -q
```

Tests use a fake gateway, the fake model and LiveKit's text testing mode: they never call
Sarvam, Anthropic or Plivo.
