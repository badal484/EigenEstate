# 0075. Pay before access: no free trial, the plan starts when the first payment is made

Date: 2026-12-09. Status: accepted. Changes ADR 0052 (trial) and the "starts now" part of ADR 0051.

## Context

Every new company got a 14-day free trial with ₹500 wallet credit, without paying. Choosing a
plan from the trial started the plan at once and issued an unpaid invoice with 7 days of grace,
so a company could pick a paid plan and use it for about a week without paying (it happened
locally: a company on Growth with its first invoice unpaid). The owner decided: no free trial
for now; a company pays before it can use the product.

## Decision

- **No trial by default.** A platform setting `new_company_trial` (Platform → Billing →
  settings, staff only) decides what a new company gets; it is **off**. With it off, the
  database trigger starts the company's billing account as **`AWAITING_PAYMENT`**, with no
  trial end and no wallet credit. Turning it on brings back the 14-day trial (ADR 0052) without
  a code change.
- **Nothing works while waiting.** `decideEntitlement` blocks every action with
  `PAYMENT_REQUIRED`, including replies and service messages (a company that never paid has no
  customers yet). The API refuses every company route with `402 PAYMENT_REQUIRED` except
  billing, the person's account, sign-in, company setup, notifications and support
  (`requireMember`; the session reads a narrow yes/no function, `billing_awaiting_payment`). The
  web app sends the owner to **Choose a plan** right after the company step of the setup
  wizard; other members see "ask the owner".
- **A first plan starts only from a verified payment.** For a company that has never paid
  (waiting, on a trial, or after the trial ended), choosing a plan creates a `PLAN_START`
  payment request for the plan, interval and today's seats (GST included), and nothing else:
  no invoice, no plan change. Choosing another plan replaces the open request (marked expired,
  "REPLACED"); choosing the same again reuses it. When the provider's verified webhook says it
  was paid, `startPlanFromPayment` starts the plan from the payment day and issues the GST
  invoice as paid. A failed attempt changes nothing.
- **Money is never lost.** If an older, replaced link is paid after the plan has started, the
  amount before GST becomes wallet credit with its own paid tax invoice.
- **Renewals keep the grace period.** Only the first payment is required up front; later
  invoices keep reminders, 7 days of grace and restriction (ADR 0052).
- **Tests.** The test database turns the trial on after migrating (`pnpm db:test:prepare`), so
  the thousands of tests that create a company can use every feature; the pay-first tests turn
  it off around creating their company (integration test files run one at a time).

## Consequences

- Sign-up becomes: Google sign-in → company details → choose a plan and pay → languages and
  team. No one uses the product without paying.
- Without a trial, the demo call is the main way a broker sees the product before paying; the
  website no longer promises a free trial.
- Existing companies are not changed by this decision.
- The invoice for a first plan is issued on the payment day, which is also the start of the
  period. If GST settings or the company's state change between choosing and paying, the
  invoice is worked out again at payment time (a rare case; staff can correct it with a credit
  note).

## Update (17 Dec 2026): the menu matches what is open

Before the first payment the app showed the full menu, the "Talk to the advisor" button and the
notification bell, although every page except billing bounced back to the plans. Now an unpaid
company sees a short menu (Billing, Profile, My sessions, Two-step sign-in), no advisor button or
bell, no Inbox/Contacts/Deals in the phone menu and no locked pages in "Jump to screen"; Home sends
the person who can pay to the plans and tells others why the company is waiting. The guard and the
API still enforce the rule; the menu only stops offering links that cannot open.
