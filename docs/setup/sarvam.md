# Sarvam (speech) setup

Sarvam turns the caller's speech into text (**Saaras v3**, language detected automatically,
code-mixed Hindi-English supported) and speaks the advisor's replies in all 11 languages of the
app: **Bulbul v4 Flash** for English, Hindi, Marathi, Gujarati, Kannada, Telugu and Bengali, and
**Bulbul v3** for Tamil, Malayalam, Punjabi and Odia (ADR 0066).

## Get a key

1. Sign up at [sarvam.ai](https://sarvam.ai/developers) and create an API key. New accounts get
   free credits.
2. Put it in `.env` as `SARVAM_API_KEY=...` (never commit it). `VOICE_SPEECH_PROVIDER=auto`
   uses Sarvam when the key is set and fake speech otherwise.
3. Restart the API and `pnpm voice:dev`. In **Voice settings**, press **Play sample** for each
   language: without a key you hear a short test tone.

## Voices

Voices are chosen per language in **Voice settings**. Each language lists its Bulbul v4 Flash
voices first (conversational and customer-care styles), then the older v3 voices; picking a v3
voice switches that language back to v3. The voice name decides the model: v4 names look like
`ritu_hi_customer_warm` and speak only their own language. Defaults and lists:
`DEFAULT_VOICES` and `SARVAM_V4_VOICES` in `packages/shared/src/voice-api.ts` (the voice agent
keeps the same defaults in `apps/voice-agent/eigen_voice/speech.py`; a test checks they match and
that every name exists at Sarvam). English and Hindi default to the same person (Roopa, ADR 0068),
so a call that switches language keeps one voice; when you pick voices yourself, pick the same
person for both where Sarvam has one (Roopa, Simran). Each reply is read by the voice of the
script it is written in (Hindi in Devanagari by the Hindi voice). Our Hindi, Marathi and Punjabi call lines are written in the
female form, so pick a female voice for those languages. The **Speed** setting is sent to Sarvam
as `pace`.

## Cost (checked 5 December 2026)

From [Sarvam's pricing page](https://docs.sarvam.ai/api/pricing): speech to text about **₹30 per
hour** of audio; Bulbul v3 text to speech about **₹30 per 10,000 characters** (Bulbul v4 Flash: check the
current price on that page). The app records
an estimate per call (in paise) on the call record; the real bill is Sarvam's.

## Apology recordings

If speech output fails mid-call, the agent plays a short recorded apology. Generate the files
once with a key: `cd apps/voice-agent && uv run python -m eigen_voice.make_apology` (writes
`assets/apology/<language>.wav`). Without them a gentle chime plays and the call ends with a
callback task. Check Sarvam's terms for commercial use of generated audio.
