# Built later (scope trimmed for the deadline)

The owner asked to ship the core first (5 December 2026). These parts are deliberately not
built yet. They are also listed under "After launch" in the [launch checklist](launch-checklist.md).

**Never trimmed**: company isolation, consent, the calling window, Aadhaar masking, the quote
rule, the grounding check, payment correctness and security.

## Prompt 8

- The real Amazon SES inbound email adapter. The interface and the development simulator
  (`POST /api/v1/dev/documents/email`, API only, no screen) stay, so the adapter can be added
  without other changes.
- A staff screen for new legal rule versions. The API (`POST /api/v1/platform/legal-rules`) works;
  companies see the rules read-only on the Document settings page.
- Keyboard shortcuts on the review screen are J and K only (next and previous value).
- Browser test for the full partner journey (booking, confirmed agreement, invoiceable brokerage)
  and for the buyer asking on WhatsApp; both are covered by integration tests and advisor evals.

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

## Support and dashboards (Prompt 10)

Out of scope by the prompt itself (kept: the in-app incident banner, live chat and "call me
back"): the public status page, announcements, the feature-request board, video-call slots.

Trimmed for the deadline:

- The real inbound email adapter for tickets and service requests; the development simulators
  (`POST /api/v1/dev/support/email-in`, `POST /api/v1/dev/service/email-in`) stay.
- The WhatsApp messaging-limit alert (`WHATSAPP_LIMIT`): there is no data source for the tier
  yet; the kind exists and is never raised.

**Testing round** (owner's choice, 6 December 2026: build first, test later). Written and run
now: company isolation of every support table, staff without a grant, agent record scope on
service requests, the advisor sees only its own buyer, alert de-duplication and closing, a
blocked buyer update never reaches a provider. Moved to the final testing prompt:

- 20 support evals and the `pnpm eval:support` command (Help assistant: diagnosis, grounding,
  refund and legal refusals, prompt attacks).
- Browser tests: help search and the assistant, raising and answering a ticket, staff access
  request, service request with snags, dashboards and CSV.
- Unit tests for clocks and escalation, dashboard metric queries, the weekly summary, the worker
  support handlers' "runs twice" tests and the API routes.

## Billing (Prompt 9)

- The worker billing handlers' "runs twice" test and a full billing browser test (choose a plan,
  pay on the FAKE page, see it paid) move to the final testing prompt (owner's choice,
  6 December 2026). The money-safety tests (wallet floor, gap-free numbers, paid once, service
  messages during grace, isolation) are written and run now.
- Real Razorpay keys and a live test against Razorpay's sandbox (the adapter is tested with
  mocked HTTP and the FAKE twin).
- Per-message wallet prices per channel are one flat setting for now.

## Call review loop (automatic flags, ADR 0085)

- Browser test: a call page shows "Found automatically" with its flags and line numbers, and the
  people's tags list stays separate. The "Heard right" figure (ADR 0086) shows on the same page. The AI review verdict and its tags (ADR 0087) show there too, and a
  person's own tags stay separate.
- Browser test: the "Call quality" page (ADR 0088) lists the worst calls with their problems
  and links to each call; changing the period and "Include test calls" updates every table.
- Browser test: "Make replay test" next to an AI review problem saves it (the button becomes
  "Replay test saved"); the Call quality page lists it, and "Remove" asks first. Hidden for
  people without `voice.manage`. Written and run now: the flag rules (unit tests), flags saved
  once at the end of a call and hidden from another company (voice integration test).

## Testing (speed rules)

- Tests do not truncate tables between cases: each test creates its own companies with random
  names, so nothing is re-migrated between tests and runs stay independent.
- Docker images used by CI service containers are pulled by GitHub each run (service containers
  cannot be cached with `actions/cache`).

## Google sign-in (ADR 0063)

- The "Continue with Google" button uses a plain outline "G" in our own colours; switch to
  Google's official coloured button once branding is final.
- The worker still has handlers for the old password-reset and email-confirmation events (they
  are harmless, nothing emits them now); remove them with the unused `password_hash` column in a
  later clean-up migration.

## Telephone cost of calls (16 Dec 2026)

- The worker reads call costs from the platform Plivo account's SIP trunk records only
  (`apps/worker/src/voice-cost.ts`). Calls on a company's own Plivo account keep a telephone
  cost of 0 until the job also reads each company connection's records with its own keys.
- Plivo bills in US dollars; the rupee rate is one setting (`TELEPHONY_USD_INR_RATE`) changed by
  hand from the invoice, not a daily exchange-rate feed.
- **Per-line unlimited calling plan** (ADR 0094): a fixed monthly price per concurrent AI calling line; needs a per-company limit on calls at the same time and a per-line plan.
