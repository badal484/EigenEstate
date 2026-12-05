# 0034. Text mode and test calls speak the same call protocol

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- "Talk to the advisor" has two modes: **microphone** (LiveKit and the Python agent) and **type**
  (text mode). Text mode is a small TypeScript client (`apps/api/src/routes/voice/text-agent.ts`)
  that calls the same voice gateway endpoints in the same order as the Python agent, with typed
  text in place of speech. It holds no rules of its own.
- Test calls are marked `testMode`: tools read real company data but run as dry runs; nothing is
  sent to customers or saved to the CRM; consent and language are never changed; the after-call
  job writes the summary but skips CRM updates and usage.
- Only the person who started a test call can drive it (`voice.test` permission, admins).
- The voice evaluation (`evals/voice`, `pnpm eval:voice`) and the browser test run through text
  mode too, so they exercise the real gateway.

## Consequences

- The voice advisor can be tried and tested without LiveKit or speech keys.
- Speech-specific behaviour (fillers timing, interruptions, silence, redaction while the caller is
  still speaking) is tested in Python with LiveKit's text testing mode.
