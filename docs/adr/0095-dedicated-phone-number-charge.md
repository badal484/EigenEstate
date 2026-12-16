# ADR 0095: A monthly charge for dedicated phone numbers

Date: 2026-12-17. Status: accepted (owner approved option 2).

## Context

Every company that makes AI calls needs its own number: buyers call it back, and a campaign never
falls back to another company's number. Numbers rented on our Plivo account (`PLIVO_PLATFORM`)
cost us a monthly rental that plan prices did not cover. Checked on our Plivo account
(17 Dec 2026): a Bangalore local number is $2.50 a month, about ₹292 with 18% GST and a 3% card
currency charge. Other series (1601, 140) may cost more; check when one is rented.

## Decision

- Plans have `included_numbers` and `extra_number_minor` (migration
  `20270111000000_plan_phone_numbers`). Version 3: Starter includes none, Growth and
  Enterprise include one; every other number costs ₹749 a month (about 60% profit).
- The renewal invoice adds one line, "Dedicated phone numbers above N", counted when the invoice
  is made (`billableNumbers`: our ACTIVE `PLIVO_PLATFORM` numbers), billed in advance like seats.
  A number added in the middle of a period is first charged at the next renewal.
- A company's own Plivo numbers (`PLIVO_COMPANY`) and test numbers are never charged: the
  company pays Plivo itself.
- Older plan versions keep 0 and ₹0, so nothing changes for companies already on them.
- Staff set both values in the plan editor; saving makes a new plan version as before.

## Consequences

- The first-plan payment and mid-period upgrades do not include numbers (a company has no
  numbers before its first payment), so a paid amount always matches its invoice.
