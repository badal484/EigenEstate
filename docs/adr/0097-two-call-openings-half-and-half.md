# ADR 0097: Two call openings, half and half

Date: 2026-12-20. Status: built, switched off (needs prompt v25 live and the owner's go).

## Context

Of 463 answered calls on which a person spoke (10 to 18 December), 220 ended at or before the
introduction. "Is this a good time to talk?" (ADR 0076) is easy to say no to, and the line sounds
like a sales call. The owner asked for a shorter opening to be tried, switched off until they say go.

## Decision

- **A (today):** "Ram here from PinClick. You enquired about a property in Bengaluru. Is this a good
  time to talk?" **B (new):** "Ram from PinClick, about the home you enquired for in Bengaluru. Are
  you still looking?" Hindi has the same pair. Both follow "am I speaking with X?".
- **`VOICE_OPENING_TEST_ORGS`** lists the companies (ids) that try it. Empty, the default, is off.
- **The person decides the half** (`openingArm`, a hash of the contact id): someone called twice hears
  the same opening twice.
- **Only comparable calls are marked** (`calls.briefing.openingTest`): outgoing lead calls where either
  opening could be said (name known, one city, nothing else known, no own opening line). Test calls
  always hear A and are not marked.
- The recording notice and the truth about being an AI are the same in both.
- The words live in v25, so v24 (live) is untouched.
- **Results:** `apps/api/scripts/opening-test.sql`, numbers only: people who stayed, left, said they are
  not looking, or agreed to a call back. One call per person; voicemails are left out.

## Consequences

- Decide after about 400 people per opening (enough to see 53% become 63%); fewer can differ by luck.
- B may also bring more quick "no" answers. So `callback` counts as much as `stayed`.
- The existing `voice_ab_tests` table compares voice profiles and is not connected to calls; it was not
  used here.
- When one wins, it becomes the only opening in a new prompt version and the switch is removed.
