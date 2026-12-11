# ADR 0088: Call quality page

Date: 2026-12-11. Status: accepted (owner decision: call review loop, step 4).

## Context

Steps 1 to 3 put problems on each call: timing flags (ADR 0085), mishearing (ADR 0086) and the
call judge (ADR 0087). They were only visible one call at a time, so nobody could see which
problem is most common, which language suffers most, whether a new advisor prompt made calls
better or worse, or which calls to listen to first.

## Decision

- `GET /voice/quality?days=1&includeTests=true` (permission `voice.calls.view`, the member's
  own company only) counts the problems the system found (`AUTO_` and `AI_` tags with no
  reviewer; `AI_REVIEWED` is the verdict, not a problem; people's own tags are left out) on
  ended calls where the caller spoke:
  - per problem: how many calls had it and how often;
  - per call language (its first language), with "heard right" from the measured lines;
  - per advisor prompt version: calls now record the prompt set they ran on
    (`calls.prompt_version`, "v19@<hash>"; older calls show as "before versions were
    recorded");
  - the 5 worst calls, by a score where serious problems count more (no reply, failure, made
    up, caller unhappy, missed a person: 3; long wait, wrong language, ignored, misunderstood,
    pushy: 2; anything else: 1), with the judge's verdict and the line of each problem.
- The counting is one plain function in `@eigen/shared` (`summarizeQuality`), unit-tested.
- The page `/voice/quality` ("Call quality") opens on today, so it is the daily list to listen
  to; 7, 30 and 90 days compare languages and versions.

## Consequences

- The owner sees each day which calls to listen to and what to fix first, and can tell after a
  prompt change whether problems per call went down.
- The numbers are only as good as the flags and the judge; a few wrong tags matter less across
  many calls. People's own tags stay on the call page as the reference.
- Bad moments found here become replay tests in step 5.
