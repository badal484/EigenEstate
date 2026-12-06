# 0050. A local Aadhaar pass before any outside OCR, and masked page images only

- **Status:** accepted (supersedes the "Sarvam sees pages before masking" part of 0046)
- **Date:** 2026-12-06

## Context

Until now Sarvam Document AI received scanned pages exactly as uploaded: Aadhaar numbers and
Aadhaar QR codes were only masked after its text came back. Sarvam keeps job files for about
8 days and has no written no-training promise. Aadhaar law and the DPDP Act expect us to share
as little as possible, and an Aadhaar card should never leave our servers.

## Decision

- **Local first pass.** Before a scanned page leaves our servers, a self-hosted engine reads it
  on our own server, ONLY to find Aadhaar numbers (Verhoeff check plus keyword) and Aadhaar QR
  codes. The engine is **Tesseract** (Apache-2.0, English + Hindi, installed with
  `apt install tesseract-ocr tesseract-ocr-hin`). We black out what it finds and send only that
  re-encoded masked image.
  Tesseract is chosen because it is boring, well known, runs offline and reads the Latin digits
  and English/Hindi headers that every Aadhaar letter and card carries.
- **Identity-looking pages stay here.** A page with the Aadhaar layout, an Aadhaar QR code, or a
  number the pass is unsure about is read by Tesseract only (method `LOCAL_OCR`). The document is
  marked IDENTITY and the reasons are recorded (`KEPT_LOCAL`).
- **Digital PDFs** are masked from their text layer before anything reads them (they never left).
- **Second safety net.** Sarvam's returned text is masked again.
- **Fail closed.** Without the local engine, scanned pages wait. Production refuses to start
  without `DOCUMENT_LOCAL_OCR=tesseract`. Tests use a FAKE twin that reads the synthetic
  fixtures. A spy on the reader proves no unmasked number or QR reaches it.
- **Masked page images.** Every page is stored as a masked image. The download copy is always
  built from those images, never the original. Originals can be opened only when "keep
  originals" is on with a reason AND by someone with `documents.view_identity`; each view is
  audited.

## Consequences

- Tesseract must be installed on the API and worker hosts (and in CI for the documents tests).
- Pages of identity documents are read with Tesseract's quality, not Sarvam's. That is acceptable:
  we only need their type and masked number, never their details.
- A rare false "unsure" keeps an ordinary page local (lower OCR quality for that page). We prefer
  that to sending a possible Aadhaar number out.
- Downloads of digital PDFs are now image PDFs (no selectable text). The text stays searchable
  in the app (Ask, page text).
