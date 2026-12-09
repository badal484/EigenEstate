# 0074. Shared email sender for companies without their own email

Date: 2026-12-09. Status: accepted.

## Context

Customer emails (reminders, booking and payment updates) go through each company's own email
connection (SMTP or SES). Most brokers do not know SMTP; until they connect one, every customer
email is blocked as "Channel not connected", so new companies get no buyer reminders at all.

## Decision

- A new email provider, `EIGEN`: Eigen Estate's own mail service (Resend through Nodemailer,
  the same transport as our own emails). It is a normal `channel_connections` row, so consent,
  quiet hours, records, retries, the circuit breaker and pause/disconnect all work unchanged.
- Every company with no email connection gets one: at creation (`notify.shared-email` on
  `organization.created`) and, for existing companies, when the worker starts. Never re-added
  once the company has any email connection, including a disconnected one.
- Sent as `"<Company> via Eigen Estate" <SHARED_EMAIL_FROM>` with Reply-To the company's
  address (the owner's email at first, editable on the Channels page). No Eigen Estate logo.
- **Service emails only.** The hub never chooses it for MARKETING (`SHARED_SENDER_SERVICE_ONLY`)
  and the adapter refuses marketing too: marketing complaints would harm the shared sending
  reputation of every company.
- **Daily allowance per company** (`SHARED_EMAIL_DAILY_LIMIT` = 50 per India day, per-connection
  `dailyLimit` up to 500), checked right before sending; the rest waits until 10:00 India time
  the next day. One company cannot use up the shared allowance.
- Connecting the company's own email replaces the shared sender (it is marked DISCONNECTED in
  the same transaction).

## Consequences

- New companies' buyer reminders work from the first day.
- Sending reputation is shared: the sender should be a subdomain (`mail.eigenestate.com`) so the
  main domain's mail is not affected; bounces and complaints on Resend need watching.
- Volume counts against our Resend plan (the free plan allows about 100 a day in total); upgrade
  before several companies are active.
- Step 2 (later): companies verify their own domain through Resend from Settings, without SMTP
  passwords.
