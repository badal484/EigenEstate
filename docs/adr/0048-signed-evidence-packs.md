# 0048. Signed evidence packs for brokerage claims

- **Status:** accepted
- **Date:** 2026-12-06

## Context

Brokerages must prove a claim (the partner agreement, the booking, registration) to a developer,
sometimes months later. A ZIP of files can be changed after it is sent.

## Decision

- The evidence pack is a ZIP built on request from the deal's **masked** documents (identity
  documents only when asked for by someone with `documents.view_identity`).
- `manifest.json` lists every file with its SHA-256, the deal and the time; it is signed with
  HMAC-SHA256 using `EVIDENCE_SIGNING_KEY` over a fixed prefix plus the manifest.
- "Check a pack" (`POST /documents/evidence-pack/verify`) reports `BAD_SIGNATURE`,
  `FILE_CHANGED`, `FILE_MISSING` or `EXTRA_FILE`. Building a pack is audited
  (`evidence_pack.created` with the manifest hash).

## Consequences

- Anyone can see a pack was changed; only we can check the signature (an HMAC, not a public-key
  signature). A public-key signature can be added later without changing the manifest.
- `EVIDENCE_SIGNING_KEY` must be kept as long as packs may be checked.
