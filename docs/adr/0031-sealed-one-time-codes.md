# 0031. Customer one-time codes travel sealed and are erased once sent

- **Status:** accepted
- **Date:** 2026-12-05

## Context

Messages with secrets (sign-in links, one-time codes) are never stored readable (ADR 0020).
Team emails with secrets are sent inside the same step, but a customer's verification code goes
through the worker (consent check again, WhatsApp then SMS fallback). Stored without text, it
would have arrived **empty**; a browser test found this.

## Decision

- For a secret message to a customer the hub stores the rendered text and variables
  **encrypted with the company's data key** (`messages.sealed_content`, ADR 0021). The readable
  columns stay empty.
- The worker decrypts it only to send it. The sealed copy is erased as soon as the message is
  sent, fails for good, is cancelled or blocked; a code older than 15 minutes is never sent and
  is erased by the retention job.
- A fallback to SMS carries the code over, still sealed.
- **A secret message with no sealed content is marked FAILED (`CONTENT_NOT_STORED`) and never
  sent empty.**

## Consequences

- Codes exist in the database only encrypted and only for minutes.
