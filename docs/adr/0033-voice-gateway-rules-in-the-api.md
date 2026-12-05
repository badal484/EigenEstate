# 0033. The voice gateway: every rule in the API, Python only moves speech

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- The voice agent (`apps/voice-agent`, Python, LiveKit Agents 1.9) hears, speaks and keeps
  turn-taking natural. It holds **no business rules**.
- For every step it calls the API's **voice gateway** (`/api/v1/internal/voice/calls/:id/...`):
  `inbound`/`start`, `caller` (each caller line: redaction, language, don't-call, recording
  objection, direct handover signals, masking for the model), `tools/:name` (the shared tool
  gateway, ADR 0025), `check` (grounding of one sentence), `agent` (each spoken line with speed
  metrics), `transfer`, `transfer/result`, `callback`, `events`, `recording`, `end`.
- Two locks: the service token and a signed **per-call token** (one company, one call, 2 hours).
- LiveKit room metadata carries **only the call id**; the agent refuses anything else.
- The model is reached from Python (streaming, for speed) with the system prompt, tools and
  correction note served by the gateway; it never gets a database handle, a provider or `fetch`.

## Consequences

- WhatsApp, web chat and voice share prompts, tools, grounding, consent and handover rules.
- Each call step is an HTTP round trip inside our network (a few milliseconds); the sentence
  check targets under 50 ms.
- The voice agent cannot work without the API (by design).
