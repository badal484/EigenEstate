# 0037. Recordings, transcripts and live redaction

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- Recording is a company setting (on by default). The opening line says the call may be
  recorded; "don't record" stops it at once (`recordingState = OBJECTED`, a system line in the
  transcript). Recordings are encrypted with the company's data key, served only to people who
  can see the call, and deleted after the retention period (default 90 days) by the worker.
- Transcripts store each line with speaker, time, language, checks, tools and speed metrics.
- **Aadhaar, card numbers, PINs and passwords** are handled three times: the Python agent notices
  a sensitive number while the caller is still speaking and politely interrupts; the gateway
  removes them from the stored line; the model only ever sees masked text with placeholders
  sealed per call and erased when the call ends.
- The after-call job writes summary, outcome and next step (model, or a plain template with the
  FAKE model), then adds to the CRM only through the normal rules (requirements add, never
  overwrite; a different value becomes a suggestion for a person).

## Consequences

- Sensitive numbers never reach storage, logs or the model.
- Recording objections are honoured even if the caller says so mid-sentence.
