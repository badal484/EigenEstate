# ADR 0082: Launch campaigns without second-person approval

Date: 2026-12-10. Status: accepted (owner decision).

## Context

Previously, `MARKETING` and `SERVICE` campaigns required a second person with `campaigns.approve`
to approve a campaign before it could be launched (`SELF_APPROVAL` / `APPROVAL_REQUIRED`). For
small brokerages and solo-owner teams in production, this blocked launching any campaign when only
one person was in the workspace.

## Decision

- `POST /campaigns/:id/launch` (`campaigns.manage`) now launches a campaign directly from `DRAFT`
  or `PENDING_APPROVAL` after running `campaignProblems` validation and outbound/emergency-stop
  checks, without requiring a second-person approval.
- `POST /campaigns/:id/approve` no longer rejects the campaign's creator (`SELF_APPROVAL`).
- In `CampaignDetailPage.tsx`, `DRAFT` campaigns show **Launch** directly for users with
  `campaigns.manage`.
- All other campaign safety rules remain unchanged: `canContact`, 09:00–21:00 IST calling window,
  number series / A2P checks, and emergency stop / `stopAll`.
