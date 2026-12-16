# ADR 0080: Plan prices (version 2): a monthly fee plus a prepaid wallet for calls

Date: 2026-12-10. Status: accepted (owner approved the prices); prices replaced by ADR 0094 (version 3).

## Context

The plan catalogue from Prompt 9 held placeholder prices. Measured test calls and current provider
price lists put the cost of one connected AI call minute at about ₹3.50:

| Piece               | Per minute  |
| ------------------- | ----------- |
| Phone line          | about ₹0.50 |
| LiveKit             | about ₹0.35 |
| Speech to text      | about ₹0.50 |
| Text to speech      | ₹0.40–0.80  |
| AI model (measured) | about ₹0.70 |
| Servers             | about ₹0.30 |

At that cost the placeholder plans gave Growth 1,500 included minutes (more than half its price)
and Enterprise extra minutes at ₹4, almost no margin.

## Decision

New plan versions (migration `20270101000000_plan_prices_v2`; each gets the next free version).
Companies on older versions keep them until they change plan. Prices are monthly, GST extra:

| Plan       | Price        | Seats (extra) | Call minutes included | Extra minute |
| ---------- | ------------ | ------------- | --------------------- | ------------ |
| Starter    | ₹2,999       | 3 (₹799)      | none: pay as you go   | ₹9           |
| Growth     | ₹9,999       | 10 (₹699)     | 500                   | ₹7           |
| Enterprise | from ₹29,999 | 30 (₹599)     | 3,000                 | ₹6           |

- Yearly is ten times the monthly price.
- Extra minutes, WhatsApp and SMS are paid from the prepaid wallet (already the billing design),
  so heavy use is paid before it happens. Message charges from Meta and carriers stay at cost.
- **Floor:** no plan or custom deal sells an AI call minute below ₹5.
- Starter now has AI calls pay as you go (it had none), so small teams can try calling without
  upgrading. The website shows the same numbers (`PRICING_CONFIG`, no longer a placeholder).

## Consequences

- Provider prices are checked every quarter. A cost rise of more than 15% changes the extra-minute
  rates in a new plan version, with 30 days' notice to companies.
- Not built yet (owner checklist): a one-time onboarding fee and a paid pilot credited to the first
  month; both need a product and an invoice line of their own.
