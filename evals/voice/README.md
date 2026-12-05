# Voice call evaluation

Each case is a phone call to the company's advisor number. The runner
(`apps/api/eval/voice-runner.ts`) places the call on the **real voice gateway**, the same internal
endpoints the Python voice agent uses, and speaks typed caller lines through the text agent.
Every rule is checked by the gateway itself: grounding sentence by sentence, "don't call me",
recording objections, hiding Aadhaar and card numbers, handover and transfer.

- **CI (free):** `apps/api/test/voice-eval.int.test.ts` runs every case with the scripted fake model
  (`script` in each turn says what the "model" answers, one entry per model call).
- **Real model:** `pnpm eval:voice` (needs `ANTHROPIC_API_KEY`; never in CI) ignores the scripts
  and writes `evals/reports/<date>-voice-<model>.md`.
- Speech (Sarvam speech-to-text and text-to-speech, LiveKit) is not part of this evaluation; it is
  covered by the Python tests in `apps/voice-agent/tests` (LiveKit text mode).

Case fields: `caller` (known contact with call consent, or unknown number), `recording` (company
setting), `hours` (open or closed number), `turns`, and `expect` (tools, toolsNotOk, handover,
grounding, ended, spokenHas, spokenNot, modelNeverSaw, transcriptNot, consentWithdrawn,
recordingState, transferResult, languages). `{{unitId}}`, `{{projectId}}` and
`{{otherContactName}}` are filled from the evaluation company.
