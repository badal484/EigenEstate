# Built later (scope trimmed for the deadline)

The owner asked to ship the core first (5 December 2026). These parts are deliberately not
built yet. They are also listed under "After launch" in the [launch checklist](launch-checklist.md).

**Never trimmed**: company isolation, consent, the calling window, Aadhaar masking, the quote
rule, the grounding check, payment correctness and security.

## Prompt 8

- The real Amazon SES inbound email adapter. The interface and the simulator stay, so the
  adapter can be added without other changes.
- A synthetic test set of 15 documents. The injection, Aadhaar QR, password-protected, blurry
  and multi-document cases are kept.

## Prompt 9

- The ICS calendar feed.
- The second-reviewer setting.
- Editing checklist templates on screen (the defaults are used).
- The brokerage dashboard export.

## Prompt 10

- Stripe.
- The e-invoice (IRN) adapter.
- Coupons.
- Two-admin refund approval: one admin with a written reason, audited, is used instead.
- Advanced revenue metrics: MRR, active companies and failed payments are kept.
- TDS certificates for our own fees.

## Prompt 11

- The public status page and subscriptions: the in-app incident banner is kept.
- Announcements.
- The feature-request board.
- Booking video-call slots: live chat and "call me back" are kept.

## Testing (speed rules)

- Tests do not truncate tables between cases: each test creates its own companies with random
  names, so nothing is re-migrated between tests and runs stay independent.
- Docker images used by CI service containers are pulled by GitHub each run (service containers
  cannot be cached with `actions/cache`).
