# ADR 0089: Replay tests block a bad advisor release

Date: 2026-12-11. Status: accepted (owner decision: call review loop, step 5).

## Context

Steps 1 to 4 find what went wrong on calls and show the worst ones. Nothing stopped a new
advisor prompt version from bringing an old mistake back: the voice evaluation (evals/voice) has
made-up calls only, and real calls cannot become files in this public repository (they are
customer data).

## Decision

- **A case is a moment, not a copy.** On the call page, a problem the call judge found
  (`AI_` tags, at a line) gets "Make replay test" (`voice.manage`). The case
  (`voice_replay_cases`, one company's only, RLS) keeps the call, the line, the problem and an
  optional "should instead"; the words stay in the call's own lines and go when the call is
  deleted. Speech and timing flags (`AUTO_`) cannot be replayed: they are not the model's words.
- **Replaying.** `runReplayCase` rebuilds the instructions a call of that prompt version would
  have had (`buildVoiceSystem`, now the one place the call start builds them too, from the
  call's saved briefing and the company's current settings), sends the conversation up to the
  moment with numbers masked, and takes the advisor's next reply (a tool it would use shows as
  "[uses tool: name]"). A second request (`prompts/review/v1/replay-check.md`) decides whether
  the reply repeats the problem. A missing line or an unreadable verdict fails the case.
- **The gate.** `pnpm voice:replay [version]` (local, real model from .env, never in CI) runs
  every case, saves each result on its case (Call quality page) and writes
  `evals/replays/<version>.json`: version, a hash of every file of that prompt folder, counts
  and the ids and problems of failed cases, never words from a call. The test
  `packages/agent/test/voice-replay-gate.test.ts` fails, and with it CI and the release, when
  the live `CURRENT_PROMPT_VERSION` has no record, has failures, or its prompt files changed
  after the replay. v20 was live before the gate, so it starts at v21.

## Consequences

- A fixed mistake stays fixed: every new version is checked on the real moments that went wrong.
- Replays read the company's current settings, not those of the day of the call, and only the
  next reply is checked, not the rest of the call. The checker is a model and can be wrong; a
  failed case shows its reason on the Call quality page so a person can decide to fix the prompt
  or remove the case.
- Cost: two model requests per case per replay run, added to the call's model cost.
