# ADR 0096: Code keeps count of the call, the phone prompt is short

Date: 2026-12-19. Status: accepted, live from 25 December 2026 inside prompt v26 (owner's go with v26).

## Context

The phone prompt had grown to 53 rules and 2,745 words: every bad call added one. Two calls on 18
December still went wrong in ways the rules forbid: the same question again and again, "both will
work" (2 or 3 BHK) saved as "ready or under construction" though the caller never heard that
question, "before four" booked at four, and "once a year" (one CR) accepted as a budget. The
owner: "we have made a rule book for the AI, that's why it is not performing well".

## Decision

- **The model talks, code keeps count.** `packages/agent/src/voice/tracker.ts` works out from the
  call's lines which questions were really heard, asked and answered. Pure functions, no model.
- **What code now enforces** (the gateway, so text mode and phone alike):
  - a question is asked at most twice; a third is written again (`/check`, kind `REPEATED`). The
    second try of a turn is let through, so the caller never gets silence;
  - only what the caller said is saved (`guardFacts`);
  - a budget waits on the call (`briefing.pendingBudget`) until the caller has heard it back, because
    the first saved amount stays (the AI never overwrites). The after-call record follows the same
    rule and writes "not confirmed" in the summary instead;
  - a "yes" about water, parking, schools and so on that no tool gave is never spoken
    (`madeUpAnswer`), also on the second try;
  - "before 4" is booked earlier than 4.
- **An answer in part may be followed up** (20 Dec). After "tomorrow morning" the hour may be asked,
  after "Bengaluru" the area, even past two asks. Only new words open it, so it ends by itself; a
  refusal or "I will call you" opens nothing. Found by replaying 778 answered calls (10 to 18 Dec)
  through the tracker without a model: 586 questions, 81 stopped before this change, 75 after it.
- **The model gets short notes each turn** (what was missed, misheard or already told), not rules.
- **Prompt v25** has the goal and a few principles, about a third of the length. The legal, privacy
  and honesty rules stay.
- The manifest's `callTracking` turns it on, so v24 and older behave as before.
- Only English and Hindi words are judged. In other languages nothing is blocked.
- `ADVISOR_PROMPT_VERSION` tries a version locally; production ignores it.
- **Recordings hold what was played**, not what was made: a sentence the caller cut off is cut in
  the recording too (`played.py`). Reviews of older recordings can show the advisor "talking over"
  a caller when it had stopped.

## Consequences

- A new mistake of this kind gets a test in `voice-tracker.test.ts` before it gets a prompt line.
- Word lists can miss unusual phrasing. They then do nothing, which is the old behaviour.
- `sim/compare.py` plays difficult callers against several versions and has a blind judge.
