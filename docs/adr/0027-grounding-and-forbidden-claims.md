# 0027. Every reply is checked in code before it is sent

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- **Grounding check:** every number, amount, date, area and RERA id in a reply must appear in this
  turn's tool results or knowledge passages. Indian forms are understood (₹1.25 crore =
  12500000, 64.6 lakh, Devanagari digits).
- **Forbidden content check:** a reply must not ask for Aadhaar, card numbers, PINs, passwords or
  codes from other services, and must not promise discounts or guaranteed returns (English,
  Hindi and Roman Hindi; sentences that refuse such things are allowed).
- A failing reply is regenerated **once** with a correction note; if it fails again the customer
  gets a safe fallback and the conversation is handed to a person. Failures are logged with the
  turn.
- Text from knowledge files that looks like instructions to the AI is withheld from the model
  and logged (prompt injection is data, never commands). Customer numbers are masked before the
  model sees them (`[PHONE_1]`, `[CODE_1]`); only tools see the real values.

## Consequences

- Some correct replies are retried because a number was phrased differently; we prefer that to
  an invented price.
