# Who can do what (permissions)

Every person in a company has one **role**. Code never checks role names; it checks named
**permissions** from one matrix in `packages/shared/src/permissions.ts`. A test fails if the
table below and the code ever disagree.

## Roles in plain words

| Role            | Meant for                                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------------------------- |
| OWNER           | The founder or director. Full control, including ownership.                                                      |
| ADMIN           | Office manager. Runs the team and settings; cannot transfer ownership or request deletion of the company's data. |
| MANAGER         | Sales manager. Sees all deals (from Prompt 3) and can invite people at or below their own level.                 |
| AGENT           | Sales agent on the payroll. Sees only their own leads and deals (from Prompt 3).                                 |
| CHANNEL_PARTNER | Outside broker who brings buyers. Sees only their own leads and deals; does not see the team list.               |
| VIEWER          | Read-only (for example an accountant or a director who only watches).                                            |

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
billing.view             | yes             | yes             | -               | -               | -               | -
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
partners.view            | yes             | yes             | yes             | yes             | -               | yes
partners.manage          | yes             | yes             | yes             | -               | -               | -
leads.register           | yes             | yes             | yes             | -               | yes             | -
```

## Extra rules on top of the matrix

- **Level rule.** Roles have levels: OWNER > ADMIN > MANAGER > AGENT > CHANNEL_PARTNER > VIEWER.
  A person can invite, or change someone to, only a role at or below their own level, and can
  change, deactivate or remove only members at or below their own level.
- **Last owner.** A company always keeps at least one active OWNER. The last owner cannot be
  demoted, deactivated or removed, and cannot leave; they must transfer ownership first.
- **Ownership transfer** needs the owner's password (or two-step code) again. The old owner
  becomes ADMIN.
- **Own records only (from Prompt 3).** AGENT and CHANNEL_PARTNER have `crm.records.view_own`:
  they will see only the leads, deals and documents assigned to them. Prompt 3 enforces this in
  the database (row-level security on an `assigned_user_id` column), not only in the screens.
  Until then these permissions are placeholders that no screen uses.
- **Suspended companies.** When the platform team suspends a company, every member loses access
  to its data (the database itself refuses), whatever their role.
- **Email must be confirmed** before a person can create a company (accepting an invitation from
  the email link confirms it).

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

## Where it is enforced

1. **Database (always):** row-level security. A person sees a company's rows only with an active
   membership in an active company, or as staff with an active support grant
   (`app_org_access_ok()`).
2. **API:** each route declares the permission it needs (`requireMember(req, "team.manage")`).
3. **Screens:** menus and buttons are hidden when the permission is missing (convenience only;
   the API and database are what protect the data).
