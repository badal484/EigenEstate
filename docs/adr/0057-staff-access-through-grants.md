# 0057. Staff see company data only through a grant

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- Staff roles: SUPPORT_LEAD and SUPPORT_AGENT (`PLATFORM_ROLE_PERMISSIONS`). Staff see the
  tickets queue and a company summary (name, plan, counts) through narrow SECURITY DEFINER
  functions.
- To see contacts, deals, documents or messages, staff send an access request on the ticket;
  an OWNER or ADMIN grants it (time limited, linked to the ticket) or declines. Reads use
  `withSupport` and are audited in both audit logs.
- Staff replies and status changes write an audit entry first, then act in system context for
  that one company (`asCompany`); the API guard test lists the two files allowed to do so.
- Clocks: first reply and resolution targets per priority, one escalation step when breached
  (never automatically to URGENT).
