# 0053. Billing webhooks: verified, stored raw, processed once

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- Billing webhooks have their **own table** (`billing_webhook_events`), separate from messaging
  webhooks, because they move money and need stricter rules.
- The HMAC-SHA256 signature is checked over the **exact raw body** before anything is stored; a
  bad signature stores nothing. The row is unique per provider event id (header, else a hash of
  the body), so a replay is a duplicate.
- The worker processes rows in order of arrival, once each. **Paid is final**: a late "failed"
  or "expired" never undoes it, an older event never overrides a newer one, and an amount that
  does not match is not credited.
- The wallet is credited only by this path (or a staff credit with a reason).

## Consequences

- A delay of a few seconds between payment and the screen showing "paid"; the pay page polls.
