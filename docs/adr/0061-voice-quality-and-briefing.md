# 0061. Voice AI Quality, Pre-Call Briefing, Playbooks & Coaching

- **Status:** Accepted
- **Date:** 2026-12-06

## Context

Prompt 12 prioritizes voice calling quality so calls feel like speaking with the company's best property advisor: warm, quick, never repeating known facts, in the caller's language, and measurably good.

## Decisions

1. **Pre-call briefing (`packages/agent/src/voice/briefing.ts`)**: Built server-side inside `TenantTx` before the greeting is spoken and fetched only with the per-call token (never stored in LiveKit room metadata). Includes contact profile, form of address, relationship summary, known requirements + sources, `doNotAskAgain` list, open deals/visits/bookings/deadlines/service requests, and speculative prefetched properties/next payment.
2. **Cross-channel relationship memory (`packages/agent/src/voice/memory.ts`)**: A single rolling `relationship_summary` (versioned, company-isolated) on `Contact`, updated idempotently after calls, chats, and site visits.
3. **Versioned call playbooks & objection library (`prompts/advisor/v1/playbooks/`, `prompts/advisor/v1/objections/`)**: 8 goal-specific playbooks with 8 tracked stages (`opening` -> `goodbye`) and gentle, non-pushy objection responses (English & Hindi complete; 9 regional languages drafted for native review).
4. **Speech naturalness & smart barge-in (`packages/shared/src/speakable.ts`, `apps/voice-agent/eigen_voice/speech.py`, `silence.py`)**: Indian lakh/crore and abbreviation expansion (`BHK`, `RERA`, `EMI`, `OC`, `sq ft`), tunable Sarvam Bulbul v3 speed/warmth/VAD/noise profiles, and backchannel filtering (`haan`, `ji`, `hmm`, `ok`) so short acknowledgements do not interrupt the agent.
5. **Post-call quality scoring (`packages/agent/src/voice/quality.ts`)**: 0–100 rubric across 7 dimensions with automatic coaching flags (`needsCoaching`) and p50/p95 latency tracking (`VOICE_LATENCY_TARGETS`: 800 ms p50 / 1200 ms p95).
