# ADR 0086: Measure mishearing with a second listen

Date: 2026-12-11. Status: accepted (owner decision: call review loop, step 2).

## Context

"It didn't hear correct words from the client" (owner, 11 Dec) could only be checked by
listening to recordings. There was no number per language, so no way to tell whether a change
(speech-to-text model, noise filter, keywords) made hearing better or worse. The voice agent
already keeps the caller's last seconds in memory and sends short clips to Sarvam's batch
speech-to-text (the second listen for dropped answers, and the language check). The batch
endpoint hears the whole clip at once and heard answers the live stream dropped (11 Dec).

## Decision

- When the caller stops, the agent sends that turn (up to 15 s) to Sarvam's batch endpoint once
  more, in the live stream's language so both come out in the same script
  (`SpeechRescue.turn_words`). It runs beside the reply and never delays it.
- `eigen_voice/hearing.py` counts the words of that second listen and the word edits (insert,
  drop, change) between it and the live line, after masking sensitive numbers on both sides.
- Only the two counts go to the gateway (`POST /internal/voice/calls/:id/hearing`) and into
  `call_turns.hearing_words` / `hearing_edits`; never the second listen's words. Caller lines
  only; a token for another company's call is refused.
- A caller line with 3+ words and 40% or more wrong is flagged `AUTO_MISHEARD` (ADR 0085). A
  line measured after the call ended re-runs the flags.
- The call page shows "Heard right: N% of W words"; `pnpm voice:hearing-report [days]` prints
  the same per language (local dev only).
- `VOICE_HEARING_CHECK` (default on) turns it off. Its audio seconds count in the call's
  speech-to-text cost. A line the language check moved to another language is not measured.

## Consequences

- Hearing gets a number per call and per language without anyone listening, so each speech
  change can be judged before and after.
- The second listen is not the truth: the numbers are a strong hint across many lines, not a
  verdict on one. A later step can check a sample against a person's listening, or a stronger
  model on the recording.
- Cost: one short extra Sarvam request per caller line (about ₹30 per hour of caller audio).
