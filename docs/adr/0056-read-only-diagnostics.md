# 0056. Help assistant diagnostics are read-only

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- The Help assistant answers "why did X happen" with diagnostic tools that only read. They run
  in `withMember` inside `SET TRANSACTION READ ONLY`, so even a bug cannot write, and they see
  only the asking person's company and record scope.
- Tool results are masked (phones, emails) before the model sees them and the reply passes the
  grounding check. The assistant cannot change settings; it explains where to do it.
- Assistant turns are paid by the platform and never debit the company's allowance or wallet.
- Refund and legal questions are refused with an offer to open a ticket.
