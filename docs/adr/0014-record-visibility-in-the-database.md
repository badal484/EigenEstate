# 0014. Record visibility is enforced by the database

- **Status:** accepted
- **Date:** 2026-12-06

## Context

Agents and channel partners may see only their own CRM records. If this rule lived only in API
code, one forgotten `where` clause in a list, search or export would leak other people's buyers.

## Decision

- Every CRM table has the usual company policy **plus** a visibility rule in the same RLS policy.
  The database works out the person's scope from their **active membership on every query**
  (`app_crm_scope()`), using `app.user_id`, which `withMember()` sets next to `app.org_id`:
  - `ALL`: OWNER, ADMIN, VIEWER, MANAGER with company scope, the worker, staff with a grant;
  - `TEAM`: MANAGER limited to teams: records owned by people in their teams, and their own;
  - `OWN`: AGENT: records assigned to them or shared with them (`record_shares`), and the
    contacts of those enquiries and deals;
  - `PARTNER`: CHANNEL_PARTNER: records sourced by or attributed to their firm.
- Because the scope is read from `memberships` each time, a role, team or scope change applies
  to the very next request. There is nothing cached to forget.
- A few cross-scope questions must still be answered without showing the record, for example
  "does this phone already exist?" (duplicate warning) and "is this customer protected for
  another partner?". They use narrow `SECURITY DEFINER` functions that return only an id or a
  yes/no (`crm_contact_id_by_phone`, `crm_lead_protection`), never the record.
- Teams (`teams`, `team_members`) and the per-member settings `manager_scope` and
  `channel_partner_firm_id` live on the membership and are changed in CRM settings, Teams tab.

## Consequences

- Search, export, bulk actions and counts are automatically limited; tests prove an agent
  cannot read, update, find or export another agent's records, and a partner cannot see another
  firm's leads.
- Policies are longer, so queries do slightly more work; the scope functions are `STABLE` and
  evaluated once per statement.
