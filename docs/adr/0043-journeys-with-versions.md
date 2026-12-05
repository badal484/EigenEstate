# 0043. Journeys: versions, starters switched off, and limits per contact

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- A journey is a trigger (new lead, enquiry, site visit scheduled, completed or missed,
  booking, payment due, no reply, deal stuck), exit rules and steps (wait, send a template,
  AI call, condition with yes/no branches, task, tag, requirement field, team alert).
- **Changing steps or exit rules makes a new version.** People already inside stay on their
  version; `journeys.migrate` (owners and admins) can move them to the latest one, continuing
  at the step with the same id or at the start.
- Each contact enters once per trigger event (unique key), at most N journeys at a time
  (default 2, higher priority wins), and not if contacted by a campaign in the last 7 days.
  Exit rules are checked before every step; a reply, stage change, payment or opt-out wakes
  the contact's journeys so they leave at once.
- **Six starter journeys** in English and Hindi are installed for every company, **all OFF**,
  with a plain-language summary; nothing runs until a person turns one on.
- Journey messages follow the hub's quiet hours; AI call steps follow the calling window.

## Consequences

- Editing a live journey never surprises people already in the middle of it.
- A new company has useful follow-ups ready but nothing automatic happens without a choice.
