# Sarvam Document AI (reading scanned pages)

Digital PDFs and DOCX files are read on our own servers from their text. **Scanned pages and
photos** need OCR; Eigen Estate uses Sarvam Document AI for that (Hindi, Marathi and other Indian
languages, tables). Without a key, development uses a fake reader (it reads only the synthetic
test documents) and production leaves scans waiting.

Before any page goes to Sarvam, **our own server** reads it with Tesseract only to find Aadhaar
numbers and Aadhaar QR codes, and blacks them out. Identity cards are never sent
([ADR 0050](../adr/0050-local-aadhaar-pass-before-outside-ocr.md)). Install Tesseract first:
`brew install tesseract tesseract-lang` on a Mac, `apt install tesseract-ocr tesseract-ocr-eng
tesseract-ocr-hin` on the servers, then set `DOCUMENT_LOCAL_OCR=tesseract`.

1. Use the same Sarvam account as for speech ([Sarvam speech setup](sarvam.md)); the key is
   `SARVAM_API_KEY` in `.env` (never commit it).
2. Set `DOCUMENT_READER=sarvam` (or `auto`: Sarvam when the key is set).
3. Upload a scanned page on a test deal and check the document page shows its text.

**Before going live, read their data terms** ([docs.sarvam.ai](https://docs.sarvam.ai/)):

- Sarvam sees only **masked** page images (Aadhaar numbers and QR codes blacked out on our
  server first); identity cards are read on our server and never sent.
- Jobs and files are kept about **8 days** on their side (checked 5 December 2026).
- We found **no written promise that files are not used for training**. Ask Sarvam for a written
  zero-retention, no-training agreement, and have the lawyer confirm the privacy notice mentions
  this provider.
- Pages are sent in parts of up to 10; a busy answer (429) waits as Sarvam asks.
