# 0040. Campaign delivery: lowest priority, the calling window and voice-only call campaigns

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- Campaign and journey messages go through the notification hub like everything else
  (`sendNotification`, `canContact` when queueing and again before sending) with a new priority
  **BULK**. The hub picks them up after every other due message, so a 10,000-contact campaign
  never delays an OTP, a site visit confirmation or an agent's reply.
- **The calling window applies to every campaign channel** (not only calls): 09:00 to 21:00
  India time at most, narrowed by the company's window, calling days, holidays and the
  campaign's own days. It is checked three times: when enrolling (each contact waits for the
  first allowed time), when the worker picks contacts, and right before the provider is
  called (`bulkSendVerdict`: outside the window the message waits for the next allowed time).
  The clock is the server's, never the browser's.
- **AI call campaigns are voice-only**: one call goal, no message variants, one call per contact
  at a time, company and per-number concurrency, per-minute and daily caps. Mixing calls and
  messages in one campaign made consent, cost and results unclear; a journey can combine them.
- Pacing: contacts per minute is spread over 5-second ticks; enrollment and claiming use
  pages of 500 and `FOR UPDATE SKIP LOCKED`, so two worker copies never take the same contact.
  Enrolling 10,000 contacts takes under a second locally (integration test).

## Consequences

- A campaign started at 20:55 sends a few messages and continues the next allowed day.
- Two workers can run safely; the database holds one enrollment per contact and campaign.
