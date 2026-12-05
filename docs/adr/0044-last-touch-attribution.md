# 0044. Results: last-touch attribution and masked CSV export

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- Every campaign or journey message or call writes an `outbound_touches` row.
- A **reply or site visit** counts for the campaign or journey that last reached the contact
  within 14 days before it; a **booking** within 60 days (both settable). One result counts for
  one campaign or journey only (last touch), computed in SQL when results are read.
- Results show sends by status, channel, variant and language, AI calls (placed, answered,
  minutes), estimated cost against the budget, and the attributed replies, visits and bookings.
- CSV export needs `campaigns.export`, shows phone numbers partly hidden (`+9190•••••123`) and
  is audited (`campaign.results_exported`).

## Consequences

- Simple and explainable to a broker; it overstates the last campaign and ignores earlier
  ones. Multi-touch models can come with reports (Prompt 13).
