# 0073. Buyer deadline reminders: the buyer's own deadlines, by email first

- **Status:** Accepted
- **Date:** 2026-12-09
- **Changes:** ADR 0047 (buyer reminders came only from the "Payment reminders" journey)

## Context

Deadlines come in ten kinds. Every kind already reminds the team (in-app alerts to the deal
owner 7, 3 and 1 days before and on the day; managers when overdue). Only instalments reminded
the buyer. Several other deadlines are the buyer's own job and costly to miss: depositing TDS,
giving the TDS certificate to the seller, presenting the agreement for registration, the loan
sanction expiring, possession, and the rent agreement's notice, lock-in and renewal dates. The
owner asked for buyer reminders for these, sent by email now; WhatsApp later.

## Decision

- A second buyer reminder journey, **"Buyer deadline reminders"** (trigger `DEADLINE_DUE`, starter
  `deadline_reminders`, SERVICE, OFF until a person turns it on). It works exactly like Payment
  reminders: it reads the deadline (the one home for due dates), is keyed `deadline:<id>` so a
  deadline is reminded once, is entered from the `deadline.created` event or by the 5-minute time
  scan when the date is within N days (default 7), sends "in 7 days", "in 3 days", "tomorrow"
  and "today" (a reminder whose day has passed is skipped as untrue), then creates a task for the
  owner. It leaves when the deadline is done, waived or cancelled (`DEADLINE_DONE`).
- Kinds: `BUYER_DEADLINE_KINDS` in `@eigen/shared` (TDS deposit and certificate, registration,
  possession, loan sanction expiry, rent lock-in end, notice and renewal). **Instalments stay with
  Payment reminders** (so the two journeys never remind the same deadline), and **"Other"
  deadlines are not sent** (their titles are written for the team).
- The buyer is the deadline's contact, else the deal's main contact; a deadline with neither is not
  reminded. A cancelled booking's deadlines are not reminded.
- **One template per timing, not per kind**: `deadline_due_7d`, `_3d`, `_1d`, `_today`, with a
  `{{task}}` variable holding the kind's sentence (`BUYER_DEADLINE_TASK`) in the language the
  message will use (the hub's chain: buyer, company, English; starters exist in English and
  Hindi). Four WhatsApp templates to approve instead of 32.
- **Email only for now.** The journey's send steps list only EMAIL. The four templates already
  have WhatsApp and SMS text (WhatsApp versions stay DRAFT until Meta approves them). Turning
  WhatsApp on later = approve the templates, then add WHATSAPP to the steps' channels (a new
  journey version).
- New starters reach existing companies: at start the worker installs any missing starter journey
  (OFF) for every active company; existing journeys and edited templates are never touched.

Every rule still applies to every message: `sendNotification` with BULK priority, `canContact`
(SERVICE consent for email), quiet hours, the emergency stop.

## Consequences

- Buyer reminders now come from two journeys that split deadlines by kind, never overlapping.
- The task sentences are general reminders, not legal or tax advice; the TDS wording should be
  checked with a chartered accountant before go-live (launch checklist).
