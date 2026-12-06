# 0054. Wallet debited when a message is queued; AI billing scope

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- A paid message is **debited when it is queued** (inside the same transaction) and refunded if
  it is never sent (blocked, failed, cancelled). The check right before sending does not charge
  again (`alreadyPaid`). This makes parallel sends unable to cross the floor (row lock on the
  account) and keeps the ledger simple.
- Journey steps are not metered separately (each message is); voice telephony is billed through
  minutes in the allowance and overage, not the wallet. Playground AI turns are not billed.
- The AI advisor reads billing tables only through its own `advisor_scope` policies (to check
  entitlements), never invoices or payments.

## Consequences

- A message that fails after queueing shows a debit and a refund in the ledger, both visible to
  the company.
