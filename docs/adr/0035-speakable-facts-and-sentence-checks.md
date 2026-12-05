# 0035. Speakable facts and a grounding check per sentence

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- Tool results carry **speakable** forms next to the raw values: amounts ("बावन लाख रुपये"),
  dates, phone numbers and RERA numbers, in the call's language (`addSpeakable` in
  `@eigen/shared`, fixed weekday and month tables so they never depend on the machine's ICU).
- Replies are streamed and split into sentences; **each sentence is checked** by the gateway
  (`checkSpokenSentence`: numbers, money, dates, names and claims must come from a tool result,
  the caller's own words, or the knowledge base) **before** it is spoken.
- A failed sentence is not spoken; the model regenerates once with a correction note. If that
  fails too, the caller hears the fallback line and is offered a person. What was already
  spoken stays spoken.
- Pronunciations (project names, localities, developer names) are applied after the check, just
  before text-to-speech, so checks run on the written form.

## Consequences

- No unchecked fact is ever said aloud, at the cost of a short pause per sentence (target under
  50 ms per check).
- Free conversation without facts ("Which city are you looking in?") passes immediately.
