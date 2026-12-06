# 0052. Trial credit and grace for service messages

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- A new company starts a trial with **₹500 wallet credit**, added by a database trigger when its
  billing account is created (no code path can forget it).
- The wallet has two floors: **zero** for marketing and bulk messages, and **minus the grace
  credit (₹200)** for one-to-one service messages and a person's replies, so a buyer waiting for
  an answer is never cut off because a top-up is late.
- Late payment: reminders on days 1, 3 and 5; PAST_DUE from the day after the due date (warnings
  only); RESTRICTED after the grace days (paid actions stop). Service messages and replies are
  never blocked in any of these states; only a staff suspension stops them.

## Consequences

- A company can owe up to ₹200 in service messages; it is recovered from the next top-up.
