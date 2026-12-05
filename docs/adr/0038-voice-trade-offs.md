# 0038. Smaller voice advisor decisions

- **Status:** accepted
- **Date:** 2026-12-05

## Decisions

- **Speech:** Sarvam Saaras v3 (speech to text, language "unknown" with code-mix) and Bulbul v3
  (text to speech), voice per language; FAKE speech without a key (type instead of speaking).
  Turn-taking with Silero and LiveKit's multilingual turn detector.
- **Fillers** after 0.7 s waiting for a tool, never the same twice in a row; a slow model gets a
  filler and one retry, then the caller is offered a person (`MODEL_FAILED`).
- **Silence:** a gentle prompt after the company's silence setting (default 6 s), goodbye after
  the set number of prompts. **Maximum length** (default 15 minutes) with a warning one minute
  before.
- **Speed targets** from the caller stopping to the advisor starting: p50 under 1.5 s, p95 under
  2.5 s, measured per turn (speech final, model first words, check, first audio, total) and shown
  on Voice health.
- **Costs** per call in paise (phone line, speech to text, text to speech, model).
- **Apology audio** is generated from Sarvam by a script (licensed voices only); without it a
  chime plays. No third-party system voices are committed.
- **Keypad 0** asks for a person at any time.
- **Evaluation:** 21 scripted calls in `evals/voice` over the real gateway, fake model in CI;
  `pnpm eval:voice` scores the real model when a key is present, never in CI.
