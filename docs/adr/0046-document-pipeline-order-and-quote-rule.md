# 0046. Document pipeline: a fixed, fail-closed order and the quote rule

- **Status:** accepted
- **Date:** 2026-12-06

## Context

Property documents hold personal data (Aadhaar, PAN, bank details) and drive money and legal
dates. A wrong value, an infected file or an unmasked Aadhaar number would do real harm.

## Decision

- Every document goes through the same steps in this order, in the worker, and stops at the
  first one that cannot finish: **virus scan** (ClamAV; scanner down means wait) → **encrypt**
  with the company key → **password** (asked once, never stored) → **image quality** (ask for a
  clearer copy, or a person chooses "read anyway") → **read** pages → **mask Aadhaar** (12 digits
  with the Verhoeff check near the keywords, plus the QR code; first 8 digits hidden in text and
  image; the unmasked original is deleted unless the company keeps originals with a written
  reason) → **classify** (23 types; combined scans split) → **link** (only within the uploader's
  record scope; when the context disagrees, the Unassigned inbox with suggestions) → **extract**.
- **The quote rule**: the model must return, for each value, an exact quote from a page. A value
  whose quote is not found on that page is dropped (logged as `VALUES_DROPPED`). A person's
  correction must be on the page too, or come with a note.
- **Only masked text reaches a model** (extraction and Ask); text inside documents is data,
  never instructions (an injection fixture proves it).
- **Nothing changes before a person confirms**: values are PROPOSED until reviewed; a database
  trigger refuses a deadline from an unconfirmed value; differences with the CRM become checks
  for a person (sync rule 4), never overwrites.
- Each worker copy claims a document (`RECEIVED` → `QUEUED`) so only one reads it.

## Consequences

- Slower than reading straight away, but no unscanned file is ever opened and no guessed value
  becomes a date or an amount.
- The OCR provider sees pages before masking (masking needs its text); see the architecture
  page for its terms and the launch checklist for the lawyer check.
