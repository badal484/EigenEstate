# 0011. Platform staff: created from the terminal, company data only through a support grant

- **Status:** accepted
- **Date:** 2026-12-04

## Context

Our own staff must help customers, but customers must stay in control of their data, and a
leaked staff password must not expose every company.

## Decision

- Staff are rows in `platform_admins`, which the app's database login cannot write. The first
  admin is created with `pnpm platform:create-admin` (uses the migration login). There is no
  website path to become staff. Non-staff get 404 on staff routes.
- Staff must use two-step login, verified in the current session.
- Staff pages read only counts and ids, through narrow audited `SECURITY DEFINER` functions.
- Company data is visible to staff only while an OWNER/ADMIN grant is active (max 72 hours,
  revocable). The database checks the grant (`app_org_access_ok()`), not only the API.
- Support is a **read-only view** (team and recent audit entries) rather than "logging in as" the
  customer: simpler to reason about and impossible to change data through. Every view is logged
  in the platform audit log and the company's audit log; the company is emailed when access is
  granted, and a banner shows while it is active.

## Consequences

Staff cannot fix data for a customer through the website; that needs a reviewed tool later.
Tests prove staff without a grant are refused and that the refusal is logged.
