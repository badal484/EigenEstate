# ADR 0087: A model reviews every finished call

Date: 2026-12-11. Status: accepted (owner decision: call review loop, step 3).

## Context

The timing flags (ADR 0085) and the mishearing measure (ADR 0086) catch silences, slow replies
and bad hearing, but not conversation mistakes: the wrong language, a skipped or repeated
question, an ignored objection, robotic wording, pushing a visit, a made-up fact. Until now only
a person reading the transcript could find those, so most calls were never checked.

## Decision

- After a call's after-call record is written, the worker asks the company's model to review
  the transcript (`judgeCall`, prompt `prompts/review/v1/call-judge.md`). It is versioned apart
  from the advisor prompts, so changing the judge never changes what the advisor says.
- Text only: the transcript as stored, with phone numbers, emails, Aadhaar, card numbers and
  codes masked again before the model sees them. The recording is not sent anywhere.
- The judge picks from a fixed list (wrong language, skipped question, repeated question,
  ignored caller, misunderstood, unnatural, pushy, caller unhappy, missed a person, made up),
  each at a line number. Unknown tags, lines that do not exist and repeats are dropped; at most 8. Notes are masked again and cut to 200 characters.
- Saved as review tags with no reviewer: `AI_<TAG>` at its line, and `AI_REVIEWED` with a
  one-sentence verdict, so a reviewed call with no problems is told apart from an unreviewed
  one. A second run replaces only these; people's tags and the timing flags stay.
- The call page shows the verdict and the tags under "Found automatically". Skipped when the
  caller said nothing or the model is the rule-based one. Its cost is added to the call's model
  cost. A failure is logged and loses only the review.

## Consequences

- Every call gets a first review the same day, with the line to listen to.
- The judge can be wrong. Its tags point to where a person should look, not a verdict; step 4
  (the quality page) counts them per prompt version and language, where a few wrong tags matter
  less, and people's own tags stay the reference.
- Cost: one extra model request per answered call (a few paise with the current models).
