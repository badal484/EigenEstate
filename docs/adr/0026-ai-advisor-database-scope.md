# 0026. The AI advisor has its own database scope

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- The advisor acts as the actor `AI_ADVISOR`. Its work runs in `db.withAdvisor({ orgId,
contactId, sessionId })`, which sets `app.actor = 'advisor'` and the current contact and
  conversation for the transaction.
- RLS policies (`advisor_scope`) then allow only: the current contact, their enquiries, deals,
  site visits and bookings, and the company's public data (projects, available units, shareable
  knowledge, price lists). Other customers, internal notes, commissions and partner details are
  invisible **to the database queries themselves**, not just hidden by code.
- Requirements the advisor learns fill only empty values; a different value becomes a
  suggestion for a person (sync rule 4).

## Consequences

- A prompt-injection attack or a tool bug cannot read another customer's data.
- New CRM tables that the advisor must read need an `advisor_scope` policy and a test.
