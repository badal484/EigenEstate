# 0022. Smaller messaging decisions

- **Status:** accepted
- **Date:** 2026-12-07

## Decisions

- **Text is rendered when the message is queued**, not when it is sent, so the log shows exactly
  what the customer gets, and a template edit never changes a message already waiting.
- **No free text by SMS.** Only DLT-registered templates whose text matches exactly. Free text on
  WhatsApp only inside the 24-hour window after the customer's last message.
- **Starter templates arrive as drafts** for WhatsApp and SMS (they need Meta approval and DLT
  registration by the company); email starters are usable at once. The local seed and the
  simulator mark them approved with made-up ids for testing only.
- **Retries** after 1, 5, 15 and 60 minutes; after the last one, the next allowed channel is tried
  if the template and the company allow fallback. Five failures in a row pause a connection for
  5 minutes (circuit breaker) and alert administrators.
- **Customer site visit messages:** a confirmation when the visit is booked and reminders 1 day
  and 2 hours before; rescheduling cancels the old reminders.
- **Message text is deleted after the retention period** (default 180 days, company setting); the
  status record stays for proof.
- **The bell updates live with server-sent events.** The database sends only "company:person" on
  a Postgres notification channel; the browser then reads its own notifications through RLS.
  No content travels on the notification channel.
- **Development clock offset** (simulator only) moves the company clock forward to try reminders
  and quiet hours; it is ignored in production.
- **Unsubscribe links are signed tokens** (company and contact ids only) with a key derived from
  the master key, and support one-click unsubscribe (RFC 8058).
- **SES sending is a placeholder**: SMTP works today; SES can be finished when a customer needs it.
