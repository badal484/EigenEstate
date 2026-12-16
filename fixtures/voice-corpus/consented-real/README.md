# Consented Real Voice Recordings (Optional)

Place consented real call recordings here only when **written consent** from the speaker is on file.

Each recording must have a pair of files:

- `<id>.wav` — 16-bit mono PCM WAV (8 kHz or 16 kHz)
- `<id>.json` — metadata:
  ```json
  {
    "id": "real_001",
    "language": "hi",
    "category": "budget_lakh_crore",
    "text": "Ground truth transcript",
    "written_consent": true
  }
  ```

`load_corpus()` automatically skips any file where `"written_consent"` is not `true`, and this folder is ignored by git for `.wav` files so customer audio is never committed to the repository.
