# Voice call evaluation (2026-12-05)

**Not run: no ANTHROPIC_API_KEY in .env.** The fake-model voice evaluation runs in CI
(`apps/api/test/voice-eval.int.test.ts`). Add a key to `.env` and run `pnpm eval:voice`
to score the real model on the calls.
