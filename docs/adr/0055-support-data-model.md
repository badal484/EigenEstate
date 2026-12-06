# 0055. Support data model

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- Tickets (`support_tickets`, `support_ticket_messages`), access requests, attachments,
  presence, canned replies, platform support settings, help articles with translations and
  chunks, proactive alerts, incidents, service requests with messages, snags, service desk
  settings, and `dashboard_daily_stats` are new tables. Every company-owned table has
  `organization_id`, forced RLS and an isolation test.
- Tickets belong to the company (company members see them by `support.tickets.view`); staff
  read them through their staff role without a grant, because a ticket is something the
  company sent to us. Internal notes are a flag on the message and hidden from members by RLS.
- Starter help articles live in code (`STARTER_ARTICLES`) and are installed create-only, so
  staff edits are never overwritten.
