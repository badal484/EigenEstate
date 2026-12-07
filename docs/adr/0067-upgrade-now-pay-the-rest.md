# 0067. An upgrade starts today; the company pays the rest of the period

- **Status:** Accepted
- **Date:** 2026-12-07
- **Changes:** ADR 0051 ("a change takes effect at the next invoice") for upgrades only

## Context

A company on Starter wanted AI calls, which only Growth includes. Choosing Growth only scheduled
it "from the next invoice", up to a month away, so the owner felt they could not upgrade at all.
The owner chose: an upgrade starts at once, and the company pays the difference for the days
left in the current period.

## Decisions

1. **What counts as an upgrade:** the account is ACTIVE on a paid plan, the interval stays the
   same, and the new plan's period price is higher than the current one's for today's billable
   seats (plan fee plus extra seats, `planLines`). Everything else (a cheaper plan, monthly to
   yearly or back, an account that is PAST_DUE or RESTRICTED) still starts at the next invoice,
   as before.
2. **The charge** (`upgradeLine` in `packages/db/src/billing/subscription.ts`): the difference
   in period price × days left ÷ days in the period, in paise as BigInt, rounded half up. Days
   left count today and stop before the period end. It is one invoice line ("Upgrade from
   Starter to Growth plan, 2026-12-17 to 2027-01-06 (21 of 31 days)"). GST is added per line by
   `issueInvoice` as for every invoice, and the number comes from the same gap-free series.
3. **What changes:** the account moves to the new plan in the same transaction. The period
   dates stay. A scheduled change (`nextPlanId`) is cleared. The entitlement cache is cleared, so
   features such as AI calls work right away. `subscription.changed` is emitted with `effective:
   "NOW"`. The invoice is due today and the Plans page goes straight to its payment page.
4. **No refund or credit for a downgrade** in the middle of a period; it waits for the next
   invoice, so no money ever goes back automatically.
5. **Unpaid upgrade invoices** follow the usual late-payment rules (reminders, PAST_DUE, then
   RESTRICTED), exactly like the first plan invoice after a trial.

## Not decided here ⚖️

- A chartered accountant confirms that a separate tax invoice for the part-period difference,
  dated the day of the upgrade, is right (owner checklist).
- Seats added later in the period are still charged at renewal, not pro rata (unchanged).
