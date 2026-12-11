# Who can do what (permissions)

Every person in a company has one **role**. Code never checks role names; it checks named
**permissions** from one matrix in `packages/shared/src/permissions.ts`. A test fails if the
table below and the code ever disagree.

## Roles in plain words

| Role            | Meant for                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| OWNER           | The founder or director. Full control, including ownership.                                                                    |
| ADMIN           | Office manager. Runs the team and settings; cannot transfer ownership or request deletion of the company's data.               |
| MANAGER         | Sales manager. Sees all records, or only their teams' if limited to teams; can invite people at or below their own level.      |
| AGENT           | Sales agent on the payroll. Sees only the contacts, enquiries and deals assigned to or shared with them.                       |
| CHANNEL_PARTNER | Outside broker who brings buyers. Sees only their firm's registered customers, deals and bookings; does not see the team list. |
| VIEWER          | Read-only (for example an accountant or a director who only watches).                                                          |

## The matrix

`yes` = allowed, `-` = not allowed.

```text
permission               | OWNER           | ADMIN           | MANAGER         | AGENT           | CHANNEL_PARTNER | VIEWER
org.view                 | yes             | yes             | yes             | yes             | yes             | yes
org.edit                 | yes             | yes             | -               | -               | -               | -
onboarding.manage        | yes             | yes             | -               | -               | -               | -
team.view                | yes             | yes             | yes             | yes             | -               | yes
team.invite              | yes             | yes             | yes             | -               | -               | -
team.manage              | yes             | yes             | -               | -               | -               | -
ownership.transfer       | yes             | -               | -               | -               | -               | -
settings.security.view   | yes             | yes             | -               | -               | -               | -
settings.security.edit   | yes             | yes             | -               | -               | -               | -
audit.view               | yes             | yes             | -               | -               | -               | -
billing.view             | yes             | -               | -               | -               | -               | -
billing.manage           | yes             | -               | -               | -               | -               | -
privacy.view             | yes             | yes             | -               | -               | -               | -
privacy.export.request   | yes             | yes             | -               | -               | -               | -
privacy.deletion.request | yes             | -               | -               | -               | -               | -
support_access.manage    | yes             | yes             | -               | -               | -               | -
crm.records.view_all     | yes             | yes             | yes             | -               | -               | yes
crm.records.view_own     | -               | -               | -               | yes             | yes             | -
crm.contacts.view        | yes             | yes             | yes             | yes             | yes             | yes
crm.contacts.edit        | yes             | yes             | yes             | yes             | -               | -
crm.contacts.merge       | yes             | yes             | yes             | -               | -               | -
crm.assign               | yes             | yes             | yes             | -               | -               | -
crm.consent.record       | yes             | yes             | yes             | yes             | -               | -
crm.consent.on_add       | yes             | -               | -               | -               | -               | -
crm.suppression.manage   | yes             | yes             | yes             | -               | -               | -
crm.deals.view           | yes             | yes             | yes             | yes             | yes             | yes
crm.deals.edit           | yes             | yes             | yes             | yes             | -               | -
crm.import               | yes             | yes             | yes             | -               | -               | -
crm.export               | yes             | yes             | yes             | -               | -               | -
crm.export.full          | yes             | yes             | -               | -               | -               | -
crm.settings.manage      | yes             | yes             | -               | -               | -               | -
teams.manage             | yes             | yes             | -               | -               | -               | -
properties.view          | yes             | yes             | yes             | yes             | yes             | yes
properties.edit          | yes             | yes             | yes             | -               | -               | -
prices.manage            | yes             | yes             | -               | -               | -               | -
units.hold               | yes             | yes             | yes             | yes             | -               | -
bookings.create          | yes             | yes             | yes             | yes             | -               | -
bookings.cancel          | yes             | yes             | yes             | -               | -               | -
bookings.payments.record | yes             | yes             | yes             | -               | -               | -
partners.view            | yes             | yes             | yes             | yes             | -               | yes
partners.manage          | yes             | yes             | yes             | -               | -               | -
leads.register           | yes             | yes             | yes             | -               | yes             | -
messages.view            | yes             | yes             | yes             | yes             | -               | yes
messages.send            | yes             | yes             | yes             | yes             | -               | -
templates.manage         | yes             | yes             | yes             | -               | -               | -
templates.approve        | yes             | yes             | -               | -               | -               | -
channels.manage          | yes             | yes             | -               | -               | -               | -
inbox.view               | yes             | yes             | yes             | yes             | -               | yes
inbox.reply              | yes             | yes             | yes             | yes             | -               | -
inbox.assign             | yes             | yes             | yes             | -               | -               | -
advisor.manage           | yes             | yes             | -               | -               | -               | -
advisor.knowledge.manage | yes             | yes             | yes             | -               | -               | -
advisor.playground       | yes             | yes             | yes             | -               | -               | -
advisor.review           | yes             | yes             | yes             | yes             | -               | -
advisor.dashboard.view   | yes             | yes             | yes             | -               | -               | yes
voice.manage             | yes             | yes             | -               | -               | -               | -
voice.calls.view         | yes             | yes             | yes             | yes             | -               | yes
voice.call               | yes             | yes             | yes             | yes             | -               | -
voice.test               | yes             | yes             | -               | -               | -               | -
campaigns.view           | yes             | yes             | yes             | yes             | -               | yes
campaigns.manage         | yes             | yes             | yes             | -               | -               | -
campaigns.approve        | yes             | yes             | -               | -               | -               | -
campaigns.export         | yes             | yes             | yes             | -               | -               | -
audiences.manage         | yes             | yes             | yes             | yes             | -               | -
journeys.manage          | yes             | yes             | yes             | -               | -               | -
journeys.migrate         | yes             | yes             | -               | -               | -               | -
outbound.settings        | yes             | yes             | -               | -               | -               | -
documents.view           | yes             | yes             | yes             | yes             | yes             | yes
documents.upload         | yes             | yes             | yes             | yes             | yes             | -
documents.review         | yes             | yes             | yes             | yes             | -               | -
documents.view_identity  | yes             | yes             | -               | -               | -               | -
deadlines.manage         | yes             | yes             | yes             | yes             | -               | -
brokerage.view           | yes             | yes             | yes             | -               | yes             | yes
brokerage.manage         | yes             | yes             | yes             | -               | -               | -
support.tickets.view     | yes             | yes             | yes             | yes             | -               | yes
support.tickets.create   | yes             | yes             | yes             | yes             | -               | -
service_desk.view        | yes             | yes             | yes             | yes             | -               | yes
service_desk.manage      | yes             | yes             | yes             | yes             | -               | -
snags.manage             | yes             | yes             | yes             | yes             | -               | -
reports.view             | yes             | yes             | yes             | yes             | yes             | yes
reports.export           | yes             | yes             | yes             | -               | -               | -
```

## Extra rules on top of the matrix

- **Level rule.** Roles have levels: OWNER > ADMIN > MANAGER > AGENT > CHANNEL_PARTNER > VIEWER.
  A person can invite, or change someone to, only a role at or below their own level, and can
  change, deactivate or remove only members at or below their own level.
- **Last owner.** A company always keeps at least one active OWNER. The last owner cannot be
  demoted, deactivated or removed, and cannot leave; they must transfer ownership first.
- **Ownership transfer** needs the owner's password (or two-step code) again. The old owner
  becomes ADMIN.
- **Record visibility (enforced by the database).** On top of the matrix, every CRM record is
  filtered by the person's scope, worked out from their membership on every query, so a change
  applies at once:
  - OWNER, ADMIN, VIEWER and MANAGER with "whole company" scope (`crm.records.view_all`): every
    record of the company.
  - MANAGER limited to "their teams" (set in CRM settings, Teams tab): records owned by people in
    their teams, and their own.
  - AGENT (`crm.records.view_own`): contacts, enquiries and deals assigned to them or shared with
    them, and the contacts of those.
  - CHANNEL_PARTNER (`crm.records.view_own`): records sourced by or attributed to their partner
    firm. A partner login must be linked to a firm in CRM settings, Teams tab.

  This applies to lists, detail pages, search, exports, bulk actions and home counts alike.
  Another company's record, or a record outside your scope, answers "not found".

- **Exports** need `crm.export`; phone numbers are partly hidden unless the person also has
  `crm.export.full`. Every export is in the audit log.
- **Messages, inbox and templates.** `messages.view` and `inbox.view` show only messages and
  conversations of contacts the person can see (same database scope as the CRM). Changing a
  template needs `templates.manage`; approving a version for sending needs `templates.approve`.
  Connecting WhatsApp, SMS or email providers and the messaging settings need `channels.manage`.
  Everyone sees and manages their own bell notifications and notification preferences.
- **AI advisor.** `advisor.manage` changes the advisor settings (mode per channel, budget,
  working hours, handover rules), the web chat widget and the visit slots of projects.
  `advisor.knowledge.manage` edits the knowledge base (FAQs, files, re-indexing).
  `advisor.playground` tests the advisor without sending anything to customers.
  `advisor.review` approves, edits or rejects AI drafts, takes over or gives a conversation
  back to the AI and rates replies (only in conversations the person can see).
  `advisor.dashboard.view` shows the advisor's costs and results. The advisor itself is not a
  member: it has its own, smaller database scope (only the customer it is talking to; see ADR 0020).
- **Contacting customers** is never decided by role: every call or message must pass
  `canContact()` (consent, do-not-contact list, quiet hours, weekly limit, DND).
- **Suspended companies.** When the platform team suspends a company, every member loses access
  to its data (the database itself refuses), whatever their role.
- **Email must be confirmed** before a person can create a company (accepting an invitation from
  the email link confirms it).
- **Voice advisor.** `voice.manage` changes the voice settings (voices, greeting, recording,
  pronunciation list, transfer list) and the company's phone numbers. `voice.calls.view` opens
  the calls list and call details; the calls themselves follow record visibility (an agent sees
  calls with their own contacts). `voice.call` starts a single "Call with AI" to a contact
  (always checked against the contact's consent first). `voice.test` uses the "Talk to the
  advisor" test page. The Call quality page and replay test results open with
  `voice.calls.view`; saving or removing a replay test needs `voice.manage`.
- **Campaigns and journeys.** `campaigns.view` opens campaigns, journeys and their results.
  `audiences.manage` builds audiences; an audience only ever contains contacts its builder can
  see (the database applies their record visibility). `campaigns.manage` builds, tests, pauses,
  resumes and stops campaigns and uses the company's "stop all outbound" switch.
  `campaigns.approve` approves a campaign before it can be launched (for MARKETING it checks the
  audience and message; for SERVICE it confirms the service reason), and never one the same
  person built (a second person must approve it). `campaigns.export` downloads results as CSV (phone numbers
  partly hidden, audited). `journeys.manage` builds and turns on follow-up journeys; editing one makes a new version
  and people already inside stay on their version. `journeys.migrate` moves them to the new
  version.
  `outbound.settings` changes the calling window, holidays, speed limits, retry rules, journey
  limits and auto-pause thresholds. `bookings.payments.record` records a payment received
  against a booking (this ends payment reminders).
- **Documents (Prompt 8):** `documents.view` shows documents the person may see (they follow
  their deal or contact; an unassigned upload is seen by its uploader and by people who see every
  record). `documents.upload` adds files. `documents.review` confirms, edits or rejects the
  values read from a document (nothing becomes a deadline before that). `documents.view_identity`
  shows identity documents (Aadhaar, PAN cards) and full PAN, card and account numbers; without
  it they are hidden or partly masked. `deadlines.manage` marks deadlines done, waived or adds
  them by hand. `brokerage.view` sees expected brokerage; `brokerage.manage` changes terms and
  status and creates the evidence pack (audited). Document settings use `org.edit`.

- **Billing (Prompt 9):** `billing.view` shows the plan, usage, wallet, payments and invoices
  (and downloads invoice PDFs); `billing.manage` chooses or changes the plan, tops up the
  wallet, pays invoices and edits the billing details (GSTIN, address). Only owners have both
  today. Every member sees the billing banner (trial ending, payment overdue, restricted) so
  they know why a paid action stopped. Platform staff can credit a wallet, record a payment,
  issue a credit note, suspend billing, save plan versions and the payment settings; each of
  these needs a reason and is recorded in the audit log.

## Platform staff (Eigen Estate team)

Platform admins are a separate flag on a person (`is_platform_admin`), not a company role.

- They see a list of companies with counts only (no customer data), through narrow, audited
  database functions.
- They can read a company's data **only** while that company's OWNER or ADMIN has granted
  support access (up to 72 hours, can be revoked at any time). Every read is written to both the
  platform audit log and the company's own audit log, and the company is emailed when access is
  granted.
- They must use two-step login. The first platform admin is created from the command line with
  `pnpm platform:create-admin`; there is no way to become one through the website.
- Staff have a support role: **SUPPORT_LEAD** (all queues, help centre editing, incident
  banner) or **SUPPORT_AGENT** (answers tickets). Both read support tickets of every company
  (never internal company data); for anything else they ask for access on the ticket, and the
  company's OWNER or ADMIN grants or declines. Internal notes are never shown to the company.
- Dashboards show each person only the records they may see (the record visibility rule).

## Where it is enforced

1. **Database (always):** row-level security. A person sees a company's rows only with an active
   membership in an active company, or as staff with an active support grant
   (`app_org_access_ok()`).
2. **API:** each route declares the permission it needs (`requireMember(req, "team.manage")`).
3. **Screens:** menus and buttons are hidden when the permission is missing (convenience only;
   the API and database are what protect the data).
