# 0020. One notification hub for every message

- **Status:** accepted
- **Date:** 2026-12-07

## Context

Customer messages in India carry legal duties (consent, DND, quiet hours, DLT registration for
SMS, WhatsApp template approval) and the product sends from many modules (CRM, voice and chat
advisors, payments, documents). If each module sent by itself, one of them would eventually
skip a check.

## Decision

- **Every message is created by `sendNotification()`** in `@eigen/db` (customer, team member or
  plain email address). It picks the channel, the language (customer's, then company default,
  then English, recording the fallback), checks `canContact()` per channel, quiet hours,
  dedupe and idempotency, renders the text, and stores the message as QUEUED, SCHEDULED or
  BLOCKED with reasons, in the caller's transaction.
- **Only the worker talks to providers**, through channel adapters (`apps/worker/src/notify/
adapters/`). Before calling a provider it claims the message and **checks `canContact()`
  again**, so a withdrawal between queueing and sending is respected. A guard test fails if
  provider libraries or provider URLs appear anywhere else.
- **Each company connects its own providers** (WhatsApp number, SMS account, email sender). Their
  secrets are encrypted with a per-company data key (ADR 0021).
- **Every status change is a row** in `message_status_events` (append-only); late or
  out-of-order provider reports are recorded but never move a message backwards.
- **Webhooks are stored first, processed later**: the public endpoint checks the signature with
  the connection's own secret, stores the raw call once (unique by body hash), and emits
  `webhook.received`; the worker processes it idempotently.
- **Every adapter has a FAKE twin** used locally, in tests and by the development simulator; it
  is refused in production.

## Consequences

- New modules send messages with one call and inherit every legal check.
- Account emails (verification, password reset, invitations) also go through the hub; messages
  with secret links are never stored in the log and are delivered inside the worker step.
- The hub is the single place to add channels later (voice calls in Prompt 6).
