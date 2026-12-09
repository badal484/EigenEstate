# 0071. One person for the whole call

- **Status:** Accepted
- **Date:** 2026-12-09
- **Changes:** how the call gateway picks the voice for each language of a call (ADR 0066,
  ADR 0068); the hint on Settings > Voice

## Context

Each language has its own voice setting, and the agent changes voice when the advisor answers in
another language. A company had English set to Shubh (a man) and Hindi still on the default Roopa
(a woman). On a real call the caller heard a man in English, then a woman in Hindi: it sounded like
someone else had picked up the phone. The owner asked for one advisor who follows the buyer's
language.

## Decision

The language still follows the buyer (a short reply such as "haan" never switches it; that rule
was already in the gateway). The **voice** is fixed per call by `callVoices(startLocale, saved)` in
`@eigen/shared`: the voice of the language the call starts in is the main voice, and every other
language gets, in order:

1. the main voice, if it speaks that language (the Hinglish "enhi" voices speak English and Hindi);
2. the same person's natural (v4 or Koyal) voice in that language (Roopa English → Roopa Hindi);
3. a natural voice of the same gender: the company's choice for that language, its default, or the
   first one offered;
4. the same person's older v3 voice (v3 voices speak every language), else any v3 voice of that
   gender.

The gender never changes mid-call, which also keeps the call lines and Hindi verb forms right
(they follow the opening voice). The gateway sends this map to the agent; the agent code is
unchanged. Settings > Voice shows, under each language, the voice a call that starts in the
company's default language really uses when it differs from the saved one.

## Consequences

- Most calls (English, Hindi, Hinglish) are one voice from start to end with an enhi main voice.
- A male call that switches to Telugu, Tamil, Malayalam, Punjabi or Odia uses an older v3 male
  voice (no natural male voice exists there yet): same person, slightly more robotic.
- A company's per-language choice is used only when it keeps the same gender.
