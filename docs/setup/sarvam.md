# Sarvam (speech) setup

Sarvam turns the caller's speech into text (**Saaras v3**, language detected automatically,
code-mixed Hindi-English supported) and speaks the advisor's replies (**Bulbul v3**) in all 11
languages of the app.

## Get a key

1. Sign up at [sarvam.ai](https://sarvam.ai/developers) and create an API key. New accounts get
   free credits.
2. Put it in `.env` as `SARVAM_API_KEY=...` (never commit it). `VOICE_SPEECH_PROVIDER=auto`
   uses Sarvam when the key is set and fake speech otherwise.
3. Restart the API and `pnpm voice:dev`. In **Voice settings**, press **Play sample** for each
   language: without a key you hear a short test tone.

## Voices

Voices are chosen per language in **Voice settings** (default list in `SARVAM_VOICES` and
`DEFAULT_VOICES` in `packages/shared/src/voice-api.ts`). Sarvam adds voices from time to time;
check the list in their docs and update `SARVAM_VOICES` if needed.

## Cost (checked 5 December 2026)

From [Sarvam's pricing page](https://docs.sarvam.ai/api/pricing): speech to text about **₹30 per
hour** of audio; Bulbul v3 text to speech about **₹30 per 10,000 characters**. The app records
an estimate per call (in paise) on the call record; the real bill is Sarvam's.

## Apology recordings

If speech output fails mid-call, the agent plays a short recorded apology. Generate the files
once with a key: `cd apps/voice-agent && uv run python -m eigen_voice.make_apology` (writes
`assets/apology/<language>.wav`). Without them a gentle chime plays and the call ends with a
callback task. Check Sarvam's terms for commercial use of generated audio.
