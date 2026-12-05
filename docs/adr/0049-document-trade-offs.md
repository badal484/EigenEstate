# 0049. Document trade-offs (what is deliberately simple for now)

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- **Brokerage is calculated, never invoiced**: expected amount with the calculation shown; GST
  and TDS are estimates; it becomes invoiceable once the agreement is confirmed; the company
  records the invoice and payments.
- **Checklists are worked out when read** from the documents (found, missing, expired, does not
  match); built-in templates only. The due-diligence screen always shows "not a legal opinion".
- **Ask never interprets the law**: it quotes the documents or says they do not say.
- **Buyers may ask only about their own deal**, only after verification, and only about the
  types the company marks shareable; identity documents never.
- **Retention**: identity documents are deleted with their pages, chunks and values after the
  company's keep-until days; deal-document retention after close is listed in `docs/later.md`.
- Items in `docs/later.md` (SES inbound, request from customer, staff rule screen, allowance
  alerts, page image boxes) wait for after launch.

## Consequences

- Fewer features, but none that changes money, dates or the CRM without a person.
