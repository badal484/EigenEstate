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

## Voicemail detection (how)

- We dial through LiveKit's SIP trunk to Plivo, so the first thing the AI hears is whatever
  answered. LiveKit's outbound SIP call does not tell us whether a person or a machine answered,
  and Plivo's own answering-machine detection belongs to its Make Call API, which this path does
  not use. ⚠️ Re-check both providers before going live; if either offers detection on this
  path, add it as a second signal (never as the only one).
- So the **voice gateway** decides from the first words heard on an outgoing call
  (`detectVoicemail` in `packages/agent/src/voice`): greetings such as "leave a message after the
  beep", "the number you have dialled is switched off / not reachable", and the Hindi
  equivalents ("बीप के बाद संदेश छोड़ें", "स्विच ऑफ है", "पहुँच से बाहर है"). The answer is
  `END_VOICEMAIL`: the Python agent hangs up **without saying anything**, the call ends as
  NO_ANSWER with reason VOICEMAIL, and the campaign retries it like a no-answer.
- Nothing is ever said to a machine: no greeting, no company name beyond the caller ID, no
  personal or booking details.
- In development the message simulator has an "Answering machine" button for simulated calls.

## Consequences

- Results show answered, placed and minutes per campaign; a voicemail never inflates them.
