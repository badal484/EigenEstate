# 0047. Deadlines are the one home for "what is due when"

- **Status:** accepted
- **Date:** 2026-12-06

## Context

Due dates come from bookings (payment schedules), confirmed document values (registration,
possession, loan expiry, rent dates, demand letters) and legal rules (TDS, RERA). Prompt 7's
"payment reminders" journey read the booking schedule directly, so a second reminder path from
documents could have sent buyers the same reminder twice.

## Decision

- Every due date is a row in `deadlines` with a `sourceKey` that is unique per company, so the
  same fact never makes two deadlines (handlers can run twice).
- Rules are versioned in `legal_rules` (platform staff only); the version in force on the event
  date is used and recorded with its inputs. Every rule shows "pending legal review" until a
  lawyer signs it off.
- **Buyer reminders come from one place**: the Prompt 7 "payment reminders" journey now starts
  from open buyer INSTALMENT deadlines, keyed `deadline:<id>`, and ends when the deadline is
  closed (a recorded payment closes it). The deadline job sends **team** reminders only
  (`notifyUser`, keyed `deadline:<id>:<days>`), escalating to people with `deadlines.manage`.
- Journey waits remember their end time (`WAIT:<stepId>:<until>`), so waking an enrollment
  early no longer skips a wait (a Prompt 7 bug found here). A payment reminder step waits until
  its lead time before the due date (10:00 India time), and a reminder whose lead time has
  already passed is skipped as outdated.
- The advisor's `get_next_payment` reads the same deadlines.

## Consequences

- A test proves a buyer gets each payment reminder exactly once, and none while the journey is off.
- Due dates are edited in one place; the CRM booking keeps its frozen schedule.
