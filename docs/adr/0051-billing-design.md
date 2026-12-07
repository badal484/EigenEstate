# 0051. Billing design: versioned plans, one entitlements gate, payment links

- **Status:** accepted
- **Date:** 2026-12-06

## Context

Companies pay a monthly or yearly plan plus usage. Money must be exact, taxes correct and card
data must never reach us.

## Decision

- **Razorpay payment links** (and a FAKE twin locally). The customer pays on Razorpay's page,
  so card numbers and UPI PINs never touch our servers. No stored cards, no subscriptions API.
- **Plans are versioned rows**; saving a plan makes a new version. A company stays on its
  version until it changes plan; a change takes effect at the next invoice (immediately from a
  trial or a trial-ended restriction; an upgrade starts at once with an invoice for the rest
  of the period since ADR 0067).
- **`checkEntitlement` is the one gate** for paid actions. It is pure in its decision
  (`decideEntitlement` in `@eigen/shared`) and cached briefly per company; every change to the
  account, wallet or usage clears the cache.
- **Staff actions** go through narrow functions (`billing_staff_audit` checks the person is
  platform staff and writes the audit row) and then run in system context for that one company.
- Paise only; GST per line, rounded half up.

## Consequences

- Recurring card charges are not possible; the owner pays each invoice by link (dunning
  reminds). Stripe and auto-debit are in `docs/later.md`.
