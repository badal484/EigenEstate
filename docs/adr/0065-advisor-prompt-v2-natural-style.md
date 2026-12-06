# 0065. Advisor prompt v2: a natural speaking style

- **Status:** Accepted
- **Date:** 2026-12-07
- **Changes:** the current advisor prompt version (`CURRENT_PROMPT_VERSION`, ADR 0028, "prompts
  are versioned in the repo")

## Context

The owner found the advisor "like a robot" in chat and on calls. The reasons were in the prompts,
not in a bug:

- `system.md` was nine safety rules, a long "how to work" list and four style lines; nothing
  showed the model what a good reply sounds like.
- The company tone was a bare label ("warm and friendly" / "formal and polite").
- `system.md` began with `{{advisorName}}` and `{{companyName}}`, which are never filled (only
  `persona.md` is): the model read raw placeholders.
- Fixed call phrases and fillers had no contractions and only five fillers per language, so
  callers heard the same lines again and again.
- Calls passed office hours as raw minutes ("540-1260") instead of readable times.

## Decisions

1. **New folder `prompts/advisor/v2/`**, now current. v1 stays unchanged, so old turns still
   name the version they used.
2. **Safety rules, correction note and context block are word-for-word the same as v1** (a test
   compares them). Only the style changed:
   - a "Style" section: react before asking, contractions and everyday words, varied replies, a
     list of stiff phrases to avoid, Hinglish when the customer writes it, and robotic vs natural
     examples. It also says style never beats the safety rules: no praising or rating localities
     (that is market knowledge, not a fact from a tool).
   - `persona.md` describes what each tone sounds like.
   - `voice.md` adds the same rules for speech.
   - the first line of `system.md` no longer has unfilled placeholders (a test checks for `{{`).
3. **English and Hindi call phrases are warmer, and there are ten fillers each.** Other languages
   are copied from v1 until native speakers review new wording. Two lines keep the full "do not"
   wording on purpose: "we will not call you again" and "please do not share Aadhaar". In
   compliance lines, being clear matters more than sounding casual. The `apology` phrase is
   unchanged because `assets/apology/*.wav` was recorded from it (a test checks this).
4. **Fixed English chat texts** (`packages/agent/src/prompt/texts.ts`: intro, fallback,
   hand-over) use contractions. They are code, not prompt files, so the new wording also shows up
   in conversations that were recorded as v1.
5. **Calls show office hours as words**, using the same `workingHoursLabel` as chat.
6. **New eval category `style`** (`evals/advisor/style.json`). It looks for stiff phrases and
   for locality praise or price predictions. With the fake model it only checks that the setup
   works; with the real model (`pnpm eval:advisor`) it measures how the advisor actually writes.

## Not decided here

- **The speech voice.** Calls use Sarvam `bulbul:v3` with the voice "priya" (the plugin
  default). `bulbul:v4-flash` has conversational and Hinglish voices but none for Malayalam or
  Odia. The speed and warmth tuning in `speech.py` (`tts_tuning_for`) is never passed to
  Sarvam. A later change will decide this, after the owner listens to samples.
- **A larger model.** With only a Gemini key the advisor uses `gemini-3.5-flash-lite` at low
  effort, which costs less but gives flatter replies than a larger model. This is the owner's choice (launch checklist).

## Consequences

- Turns now record `v2@<hash>`. Going back is a one-line change of `CURRENT_PROMPT_VERSION`.
- Future prompt edits go into v2 (or v3), never v1.
