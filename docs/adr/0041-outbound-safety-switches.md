# 0041. Safety switches: stop all, the platform emergency stop and auto-pause

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- **Stop all outbound** (per company, `campaigns.manage`): campaigns, journeys and AI calls stop
  at once; messages already queued are cancelled at the last check. Audited
  (`outbound.stop_all_changed`).
- **Emergency stop** (whole platform, Eigen Estate staff only, with a reason, platform audit):
  one row in `platform_controls`, read through `outbound_emergency_stop()`. If the database
  cannot say, the answer is "stopped" (fail closed). Company owners cannot see or change it.
- **Auto-pause** of a running campaign, with an alert to owners and admins: opt-outs above 3%
  or failures above 25% (after at least 50 sends, settable), any complaint, the WhatsApp
  quality rating dropping, or the budget being reached.
- Every check happens in the engine and again in the hub, so a stopped company sends nothing
  even if a worker was in the middle of a batch.

## Consequences

- A bad campaign can be stopped in one click by the company, or for everyone by us.
- A false alarm needs a person to resume the campaign; we prefer that to sending more.
