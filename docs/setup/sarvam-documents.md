# Sarvam Document AI (reading scanned pages)

Digital PDFs and DOCX files are read on our own servers from their text. **Scanned pages and
photos** need OCR; Eigen Estate uses Sarvam Document AI for that (Hindi, Marathi and other Indian
languages, tables). Without a key, development uses a fake reader (it reads only the synthetic
test documents) and production leaves scans waiting.

1. Use the same Sarvam account as for speech ([Sarvam speech setup](sarvam.md)); the key is
   `SARVAM_API_KEY` in `.env` (never commit it).
2. Set `DOCUMENT_READER=sarvam` (or `auto`: Sarvam when the key is set).
3. Upload a scanned page on a test deal and check the document page shows its text.

**Before going live, read their data terms** ([docs.sarvam.ai](https://docs.sarvam.ai/)):

- Sarvam sees each page **before** we mask Aadhaar numbers (masking needs the text).
- Jobs and files are kept about **8 days** on their side (checked 5 December 2026).
- We found **no written promise that files are not used for training**. Ask Sarvam for one in
  writing, and have the lawyer confirm the privacy notice mentions this provider.
- Pages are sent in parts of up to 10; a busy answer (429) waits as Sarvam asks.
