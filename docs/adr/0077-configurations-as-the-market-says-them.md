# 0077. Configurations as this market says them, and 4.5 BHK

Date: 2026-12-09. Status: accepted. Prompt version v5 (amended before any real use).

## Context

The owner listed the configurations their brokerage sells: 1 BHK (1 bedroom, 1 toilet), 2 BHK
(2, 2), 2.5 BHK (3 bedrooms, 2 toilets), 3 BHK (3, 3), 3.5 BHK (4 bedrooms, 3 toilets), 4 BHK
(4, 4) and 4.5 BHK (5 bedrooms, or 4 bedrooms and a studio, with 4 toilets). The app had no
4.5 BHK (it could only be saved as 5+ BHK), and the advisor did not know that a caller asking
for "3 bedroom 2 toilet" means 2.5 BHK.

## Decision

- New unit type **`BHK4_5`** ("4.5 BHK") between 4 BHK and 5+ BHK: database enum, shared list,
  size order for matching (4.5), CSV import ("4.5 BHK"), every language's label.
- The advisor prompts (chat, calls, after-call record) carry the table: a caller's bedrooms and
  toilets are saved as the matching configuration and repeated back the way they said it.
  "3 bedrooms" alone stays 3 BHK; if the budget looks tight, the advisor may ask once whether 2
  toilets would also work and then save both.
- v5 was amended in place instead of making v6: it was created the same day, local only, and
  never used for a real customer.

## Consequences

Searches and matching keep 4.5 BHK apart from 5+ BHK. The "2.5 = 3 bedrooms" meaning is this
market's usage and is written down here and in `UNIT_TYPE_BEDROOMS` (a size order, not a
bedroom count).
