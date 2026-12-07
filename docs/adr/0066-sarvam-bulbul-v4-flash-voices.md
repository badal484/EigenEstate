# 0066. Calls speak with Sarvam Bulbul v4 Flash where it has a fitting voice

- **Status:** Accepted
- **Date:** 2026-12-07
- **Changes:** the speech voice of calls (ADR 0061 voice quality); follows ADR 0065
- **Changed by:** ADR 0068 (English and Hindi defaults are now the same person, Roopa)

## Context

Calls used Sarvam `bulbul:v3` (the plugin default) with the voice "priya" for English and Hindi.
The owner asked for Bulbul v4 Flash, which has voices made for conversation and customer calls.
The speed setting in Voice settings (`speechSpeed`) was also never sent to Sarvam.

`bulbul:v4-flash` (in `livekit-plugins-sarvam` 1.9.1) has its own voice names. Each name includes
its language (`ritu_hi_customer_warm`, `pooja_gu_customer`) and none of the v3 names work with it.
It has no voices for Malayalam or Odia. For Tamil it only has male narration and advert voices,
and for Punjabi only male conversational voices. Our Hindi, Marathi and Punjabi call lines use
the female form ("चेक करती हूँ"), so the default voices need to be female.

## Decisions

1. **The voice name decides the model.** v4 names always contain `_`
   (`<name>_<language>_<style>`) and v3 names never do (`ttsModelForVoice` in `@eigen/shared`,
   `tts_model_for` in the voice agent). Calls, language switches mid-call, "Play sample" and the
   recording scripts all use this one rule, so no separate model setting can get out of step.
2. **New defaults** (`DEFAULT_VOICES`, the same in Python): English `neha_en_customer`, Hindi
   `ritu_hi_customer_warm`, Marathi `ishita_mr_conversational`, Gujarati `pooja_gu_customer`,
   Kannada `chaitra_kn_conversation`, Telugu `kavitha_te_conversation`, Bengali
   `roopa_bn_conversational`. Tamil (`kavitha`), Malayalam (`kavitha`), Punjabi (`simran`) and
   Odia (`ishita`) stay on v3. A test checks that both lists match and that every name exists in
   the plugin's voice list.
3. **Each language gets its own voice list** in Voice settings (`voicesForLocale`): the v4
   conversational and customer voices for that language first, then the v3 voices. Any language
   can go back to v3 there without a code change.
4. **Saved settings** (`resolveVoice`): a saved voice that is the old v3 default for that
   language (for example "priya" for Hindi) means "the default", so it moves to the new voice.
   A voice a company picked on purpose is kept. A name that is not in that language's list, such
   as a Hindi v4 voice saved for Tamil, falls back to the default. The API resolves voices when
   it reads, saves and plays samples, and before a call starts, so the voice agent only gets
   valid names. The agent also never borrows the English voice for another language.
5. **Speed reaches Sarvam:** `speech.speed` goes through `tts_tuning_for` (slightly slower for
   Tamil, Telugu, Kannada and Malayalam, kept between 0.75 and 1.3) and is sent as `pace`.
6. When the caller switches language mid-call, the agent changes the model, language, voice and
   pace together (`tts_options`).

## Not verified here

- There is no Sarvam key in tests, so no real audio was made. The owner checks each language
  with **Play sample**, which uses the same rule.
- The v4 Flash price per character has not been checked yet (owner checklist).
- `assets/apology/*.wav` and the website samples are still v3 recordings until they are made
  again. `make_apology` and `make_site_samples` now use the new voices.

## Addendum (7 Dec 2026): speech that flows

Even with v4 voices, calls sounded artificial for two more reasons:

- **A new Sarvam session for every sentence.** The agent flushed after each sentence. The
  plugin starts a fresh WebSocket session for each flushed segment, so each sentence waited for
  a new connection and started with fresh intonation. Now `flow_to_speech` (in
  `apps/voice-agent/eigen_voice/agent.py`) flushes the first line straight away, so the caller
  hears it quickly. The rest of the reply flows as one stream, and anything still waiting is
  flushed only if the next sentence takes longer than 0.4 seconds (for example during a lookup).
  Every sentence still passes the gateway check before it reaches the speech engine.
- **A waiting line on almost every question.** Fillers ("One moment, let me check") came
  after any lookup slower than 0.7 seconds. Now they come after 1.2 seconds, at most once per
  turn and never in two turns in a row (voice and text mode alike).

## Addendum (7 Dec 2026): answering sooner

A real call showed pauses of 1 to 6 seconds before the advisor spoke:

- **The turn-end model never ran.** `MultilingualModel` must be imported when the worker starts
  so it can register its model runner; it was imported inside each call, so every call fell back
  to plain pauses and waited longer before answering. `main.py` now imports it at start-up.
- **Quiet phone audio.** The voice detector sometimes missed the caller, so the silence timer
  asked "are you still there?" while they were talking. Words from speech-to-text now count as
  speaking.
- **Silent lookups.** When the model looked something up before saying anything, the caller heard
  up to 6 seconds of silence. A waiting line now comes right after the lookup in that case (still
  at most once per turn, never two turns in a row; text mode too).

What remains is inherent: about 0.8 seconds for speech-to-text to finish and about 1 second for
the model's first words. A larger or faster model is the owner's choice (launch checklist).
