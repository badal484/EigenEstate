# 0059. Service desk for buyers; refunds and legal questions go to a person

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- Service requests (payment, documents, possession, snags, complaints, refunds, other) have a
  promised time per category, a reference to quote, and buyer updates as SERVICE messages
  through the hub (`sendBuyerUpdate`), so consent and quiet hours apply and a blocked message
  never reaches a provider.
- Complaints and refund requests are flagged for a person; the advisor hands over instead of
  answering. The refund card shows confirmed payments and quoted document clauses only, never
  an amount to repay: we are not the developer and do not give legal advice.
- Snags are listed by room with a PDF; a fixed snag asks the buyer to check.
- The service desk needs the SERVICE_DESK plan feature; one-to-one SERVICE replies are never
  blocked for late payment (Prompt 9 rule).
