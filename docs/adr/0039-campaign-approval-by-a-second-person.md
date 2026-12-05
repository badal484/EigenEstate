# 0039. Every campaign needs approval by a second person

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- Every campaign, **MARKETING or SERVICE**, goes DRAFT → PENDING_APPROVAL → approved → launched.
  The approver needs `campaigns.approve` and is never the builder (`SELF_APPROVAL`), even when
  the builder is the owner.
- For SERVICE campaigns the builder writes why it is a service message (at least 10
  characters, also a database check) and the approver confirms that reason. A SERVICE campaign
  may not use a MARKETING template or a marketing call goal.
- Approval stores a **snapshot** of everything that matters (purpose, reason, channels,
  variants, template values, call goal and context, audience, start, end, days, budget). Launch
  compares it again with sorted keys (the database stores JSON in its own key order); any
  change after approval sends the campaign back to draft.
- People who can approve are told in the app (and by email if they chose so) by the worker on
  `campaign.submitted`, never inside the builder's request (record visibility forbids one
  member writing another's alerts).

## Consequences

- One person can never send a bulk message alone, which protects the company's WhatsApp
  quality rating, its DLT standing and its customers.
- Small companies with one owner must invite a second person (an admin) before their first
  campaign. This is deliberate.
