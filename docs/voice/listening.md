# Voice Listening Test & Pronunciation Verification

- **Date:** 2026-12-07
- **Branch:** `phase-voice-tuning`

## Blind Listening Lab (`/platform/voice-lab`)

- Implemented an internal platform-staff-only blind listening test page (`apps/web/src/pages/platform/VoiceLabPage.tsx`) backed by `/api/v1/platform/voice-lab/*` and Postgres table `voice_listening_ratings`.
- Candidates are blinded (`Candidate A`, `Candidate B`, ...) and scored 1–5 on **naturalness, clarity, warmth, and trust**, plus a favourite flag.
- **Status of native-speaker ratings:** **Pending native human raters** (0 human ratings recorded yet; we do not fabricate human scores). Current defaults remain `roopa_en_conversational` / `roopa_hi_conversational` (with `shubh_enhi_companion`, `shubh_hi_customer`, and `koyal_ritika_hi` available in the top candidates).

## Speak-and-Transcribe-Back Round-Trip (`pronunciation_check.py`)

Measured live on 2026-12-07 with Sarvam TTS (`bulbul:v4-flash`) → Sarvam STT (`saaras:v4`, `codemix`):

| Case                  | Voice                     | Spoken Text                                                    | Transcribed Back                                                | Match |
| --------------------- | ------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------- | ----- |
| `pune_baner`          | `roopa_en_conversational` | Riverside Greens in Baner starts around seventy-three lakh.    | `Riverside Greens IN Baner Starts around 73Lakh`                | Pass  |
| `money_lakh_crore_en` | `roopa_en_conversational` | One crore twenty lakh for a three BHK in Wakad.                | `1 crore 20 lakh for a 3 BHKIn WAKAD`                           | Pass  |
| `date_en`             | `roopa_en_conversational` | Let us book Saturday twelfth January at eleven in the morning. | `Let us book Saturday, 12th January, at eleven in the morning.` | Pass  |
| `hinglish_mix`        | `roopa_hi_conversational` | बानेर में टू बीएचके का प्राइस लगभग पच्चीस लाख से शुरू होता है।            | `बानेर में 2 BHK का price लगभग 25 लाख से शुरू होता है।`                | Pass  |
| `date_hi`             | `shubh_hi_customer`       | बारह जनवरी को सुबह ग्यारह बजे साइट विजिट पक्की कर दें?               | `12 January को सुबह 11:00 बजे site visit पक्की कर दें।`              | Pass  |
