# 0016. Double booking is impossible: a database rule plus row locking

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

Three layers, so that two people booking the same unit at the same moment get exactly one
booking:

1. **Database rule:** partial unique indexes allow only one ACTIVE booking and one ACTIVE hold
   per unit (`bookings_one_active_per_unit`, `holds_one_active_per_unit`). Even buggy code cannot
   create a second one.
2. **Row lock:** holding, booking, cancelling and changing a unit's status first lock the unit
   row (`SELECT ... FOR UPDATE`, `lockUnit()`), then re-check its status inside the same
   transaction. Concurrent attempts wait and then see the unit as BOOKED.
3. **Version check:** manual status changes from the screen send the unit `version` they saw;
   a stale version is refused with a clear message instead of overwriting.

A booking freezes the cost sheet (every line in paise, GST shown separately) and the payment
schedule from the plan template, so later price list changes never change an existing booking.

## Consequences

- An integration test fires 20 parallel booking attempts at one unit and checks that exactly one
  succeeds and the other 19 get "unit already booked".
- The worker ends expired holds every minute; the nightly reconciliation reports any unit whose
  status disagrees with its holds or bookings for a person to fix.
