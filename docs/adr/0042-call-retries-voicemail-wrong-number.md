# 0042. AI call campaign results: retries, voicemail, wrong number and "don't call"

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- No answer, busy or failed: retried after the company's gap (default 4 hours), up to 3
  attempts (settable 1 to 5), each retry again inside the calling window.
- **Voicemail counts as not reached**: it is retried like no answer and never counts as a
  success. The advisor does not leave a marketing message on a machine.
- **Wrong number** ends the enrollment (FAILED, reason WRONG_NUMBER) and is shown to the team;
  the number is not called again by this campaign.
- **"Don't call me"** during the call withdraws call consent for both purposes at once (Prompt
  6 rule) and opts the contact out of every waiting campaign and journey.
- Answered calls are COMPLETED; the after-call summary and CRM update are the same as for any
  AI call.

## Consequences

- Results show answered, placed and minutes per campaign; a voicemail never inflates them.
