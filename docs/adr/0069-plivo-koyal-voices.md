# 0069. Plivo Koyal as a second speech voice engine

- **Status:** Accepted
- **Date:** 2026-12-07
- **Changes:** call speech output (ADR 0066, ADR 0068); speech recognition stays on Sarvam

## Context

The owner asked to use Plivo's Koyal text-to-speech, which their Plivo account (already our phone
provider) includes. Measured on 7 December 2026 with the owner's keys:

- **Speed:** the first audio came 0.05 to 0.3 seconds after the text over the Realtime WebSocket.
  Sarvam took about 1.4 seconds in a comparable test (ADR 0068 notes).
- **Voices:** 33 voices. The Hindi voices also speak English: sent without a language, Koyal
  detects it per sentence, so one voice can carry a whole Hinglish call. Female voices exist for
  Hindi, English (India), Marathi, Tamil, Kannada and Bengali; Telugu and Gujarati have male
  voices only, and Malayalam, Punjabi and Odia have none.
- **Price:** Plivo lists ₹0.65 per minute (to be checked on the owner's plan).
- There is no LiveKit plugin; Plivo publishes a Pipecat service (merged 25 November 2026) whose
  request shape we follow.

## Decisions

1. **The voice name decides the engine**, as it already decides the Sarvam model. Koyal voices are
   named `koyal_<name>_<language>` (`KOYAL_VOICES` in `@eigen/shared`, the same list in the voice
   agent; a test checks they match) and map to Plivo's voice ids. Voice settings list them after
   the Sarvam v4 voices; female voices only, because our Hindi, Marathi and Punjabi call lines use
   the female form. Hindi Koyal voices are also offered for English.
2. **Our own LiveKit engine** (`apps/voice-agent/eigen_voice/koyal.py`): one Realtime context per
   reply segment over a pooled WebSocket (reused between replies), voice, language, pace and 24 kHz
   PCM in the first message, `cancel` when the caller interrupts, audio of any other context
   ignored. Fixed phrases use the Batch API.
3. **A router chooses per reply.** When a company's voices include a Koyal voice, the call speaks
   through `SpeechRouter`, which hands each reply to Koyal or Sarvam by the voice for that
   language. So a call can use Koyal for Hindi and English and Sarvam for Tamil. Both engines run
   at 24 kHz so they can alternate. The language is sent only when the call is in the voice's own
   language; otherwise Koyal detects it.
4. **Nothing else changes.** Every sentence still passes the gateway check before it reaches
   either engine; speech-to-text stays on Sarvam (Koyal is speech output only).
5. **Without Plivo keys** a Koyal voice falls back to that language's Sarvam default in calls (with
   a warning in the log), and Play sample plays the placeholder tone.
6. **Play sample** asks Koyal's Batch API for Koyal voices (`speechSample`).

## Not decided here

- Defaults stay on Sarvam (Roopa, ADR 0068). A company picks Koyal in Voice settings. The owner
  decides whether Koyal becomes the default after real calls.
- Koyal's pronunciation dictionaries (Plivo "Dictionary") are not connected to our pronunciation
  list yet.

## Consequences

- Call text is also sent to Plivo for speech, which is already our phone provider (DPDP
  processor list; owner checklist).
- When Plivo changes voice ids, update both lists together.
