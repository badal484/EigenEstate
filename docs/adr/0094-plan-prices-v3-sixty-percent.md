# ADR 0094: Plan prices (version 3): about 60% profit after every cost

Date: 2026-12-16. Status: accepted (owner approved: "keep margin 60 percent", "by considering each
and everything keep the charge"). Replaces the prices of ADR 0080; its rules (wallet, floor,
quarterly price check) stay.

## Context

Measured on 654 answered production calls (11-14 Dec 2026), one minute of AI call costs about
₹3.50: Plivo ₹0.70, Sarvam listening ₹0.13 and speaking ₹0.70, Gemini ₹0.33, LiveKit ₹1.35 (list
price), server ₹0.30. Foreign providers bill in dollars: with 18% GST that cannot be claimed back
(not yet GST-registered) and a 3% card currency charge, a minute costs about ₹4.25.

Web chat and WhatsApp replies run on Claude Opus 5.5 ($4 / $20 per million tokens): about ₹4 a
reply (₹4.85 with GST and currency charge), an estimate because no real chats have run yet. Plan
version 2 included 2,000 replies on Starter (about ₹8,000 of cost for ₹2,999) and sold extra
replies at ₹2, below cost.

Other costs: a document page about ₹0.50; a campaign send about ₹0.05 of our own servers (Meta and
carrier charges are passed on at cost from the wallet); Razorpay about 2.4% of each payment;
fixed costs (server, LiveKit plan, numbers) about ₹15,000 a month.

## Decision

New plan versions (migration `20270110000000_plan_prices_v3`). Monthly, GST extra; yearly is ten
times the monthly price:

|                      | Starter ₹3,999     | Growth ₹14,999    | Enterprise ₹44,999 |
| -------------------- | ------------------ | ----------------- | ------------------ |
| Team members (extra) | 3 (₹799)           | 10 (₹699)         | 30 (₹599)          |
| AI advisor replies   | 200, then ₹12      | 500, then ₹11     | 1,500, then ₹10    |
| AI call minutes      | none, ₹11 a minute | 400, then ₹10     | 1,200, then ₹9     |
| Document pages       | 200, then ₹2       | 1,000, then ₹2    | 3,000, then ₹2     |
| Campaign sends       | 1,000, then ₹0.40  | 5,000, then ₹0.40 | 15,000, then ₹0.30 |

- Profit when a company uses its whole allowance, in the worst case (GST not claimable): about
  60% on every plan (Starter ₹2,400, Growth ₹9,000, Enterprise ₹27,000 a month). Typical use
  (half the allowance) gives about 70-75%; GST registration adds about 8-10 points.
- Extra use earns 52-61% in the worst case and 60% or more once GST-registered. **New floor: no
  plan or custom deal sells an AI call minute below ₹9** (was ₹5).
- Only answered calls are charged, each rounded up to a whole minute (`billableMinutes`); a call
  nobody answered is free (before this, its ringing time was charged).
- No unlimited calling: heavy users top up the wallet and larger plans pay less per minute. A
  per-line "unlimited" Enterprise plan (one concurrent call per line, about ₹99,999 a line a
  month) would need a concurrency limit and is not built (docs/later.md).

## Consequences

- Companies on version 2 keep it until they change plan.
- Re-check the chat reply cost after the first 100 real chats; if it is above ₹5, raise the extra
  reply price or move chat to a cheaper model (owner decision) in a new plan version.
