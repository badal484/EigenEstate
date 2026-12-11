# ADR 0085: Automatic call flags from stored timings

Date: 2026-12-11. Status: accepted (owner decision: build the call review loop in Eigen Estate,
not in an outside tracing tool, first step).

## Context

Every voice problem fixed so far was found by the owner listening to calls ("sometimes it makes
the whole AI silent", 11 Dec). Each call already stores every line with its time and reply
speed, and fixed notes for events (the AI model failed, the caller was not heard). An outside
tool (LangSmith, Langfuse) would copy that data, add a server, and for hosted tools send buyer
transcripts outside India.

## Decision

- `detectCallFlags` (`packages/agent/src/voice/flags.ts`, pure) finds, from the stored turns:
  the caller's last words never answered before the call ended (4 s or more), or answered with
  "are you still there?"; a wait of 6 s or more for an answer; a reply slower than 3 s (over the
  p95 of real replies); first words 4 s or more after the answer; "not heard" events; AI model,
  speech-to-text and text-to-speech failures.
- The end of a call saves them as `call_review_tags` with no reviewer and an `AUTO_` tag, with
  the line number and plain notes (numbers only, never what anyone said). A repeated end
  replaces them; tags people add are never touched. They show on the call page under "Found
  automatically".
- The event notes moved from the API route into `VOICE_EVENT_TEXT`, used by both the gateway
  (writing) and the flags (reading).
- `pnpm voice:flag-past-calls` (local dev database only, admin login like
  `dev:delete-contact`) adds the flags to calls that ended before this change.

## Consequences

- Silent calls, slow replies and failures are counted without anyone listening.
- Next steps of the loop: a mishearing measure per language (live words against a slower, more
  accurate transcription of the recording), an AI judge on recordings writing more `AUTO_` tags,
  a quality page with counts by flag, language and prompt version, and flagged moments replayed
  before a new prompt version goes live.
- The limits are first guesses from 10 Dec calls; change them in `flags.ts` with the reason.
