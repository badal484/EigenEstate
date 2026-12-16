# 0093: Staff "Today" page and company page read numbers only

Date: 2026-12-16 · Status: accepted

## Context

The staff home was a company list plus sign-ups and failed jobs; the company page showed member
counts only. Staff could not see at a glance whether anything needed them, how calls went
today, or a company's wallet, calls and setup, so problems were found late.

## Decision

- Two `SECURITY DEFINER` functions give staff numbers, never a company's records:
  `platform_today()` (today's calls by result, live calls, AI cost, money in this month,
  support tickets waiting) and `platform_company_stats(org | null)` (per company: billing
  status, plan, wallet, unpaid, calls by result over 30 days, costs, counts of contacts and
  members, last sign-in, and yes/no setup facts). Both refuse anyone who is not staff; the
  company function is audited like the other staff lists.
- Calls are grouped as reached a person (COMPLETED or TRANSFERRED), voicemail or call screener,
  no answer, and failed. Test calls are left out.
- `GET /platform/today` adds the health checks (ADR 0092) and a "Needs you" list built by
  `planNeedsYou` (unit tested): placeholder invoice details and bad checks first, then
  attention checks, waiting tickets, late payers and low wallets, then companies waiting to pay.
- Buyers' names, numbers and what was said stay behind the existing support access grant.
- Staff who belong to no company land on the staff pages and see only the staff menu.

## Consequences

Integration test: `packages/db/test/platform-health.int.test.ts`.
