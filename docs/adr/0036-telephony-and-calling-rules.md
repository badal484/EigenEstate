# 0036. Telephony: Plivo and LiveKit, and calling rules in code

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- **Plivo** (Indian numbers, SIP trunking, KYC) to **LiveKit** (rooms, SIP, agent dispatch),
  India region. Companies use platform numbers or their own Plivo account (encrypted keys, ADR
  0021). Locally: native `livekit-server` or Docker, and FAKE numbers that never dial.
- **Calling rules are enforced in code**, not left to users (see
  `docs/setup/calling-rules-india.md`, researched 5 December 2026):
  - `canContact(..., "CALL", purpose, now)` before every outgoing call, in the API and again in
    the worker right before dialling;
  - number series per purpose (`ALLOWED_SERIES`): 140 for promotional; 1601 (1600 for regulated
    finance and government) or an ordinary number for service; enforced in the API, the worker
    and a database check;
  - outgoing AI calls only from numbers **declared to the telecom provider for automated (A2P)
    calls** (TCCCPR Third Amendment, 2026);
  - one AI call at a time per contact, no lists or campaigns;
  - "don't call me" withdraws call consent for both purposes immediately.
- Warm transfer: the gateway picks a person from the company's transfer list who is working now
  (number hours, else company hours) and speaks the caller's language; outside hours nobody is
  rung and a callback task is created.

## Consequences

- A company cannot make an illegal call through the app by misconfiguration.
- Promotional AI calls stay blocked until a DND provider and a 140 number are connected.
- When TRAI changes the series rules again, `ALLOWED_SERIES` and the database check change
  together (one migration).
