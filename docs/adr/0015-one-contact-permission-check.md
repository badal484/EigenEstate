# 0015. One contact-permission check (canContact) and a pluggable DND registry

- **Status:** accepted
- **Date:** 2026-12-06

## Decision

- `canContact(tx, contactId, channel, purpose, at)` in `packages/db/src/crm/consent.ts` is the
  only way to decide whether a customer may be called, messaged or emailed. Every later module
  (notification hub, AI advisor, voice agent, campaigns) must call it and respect the answer.
  It returns `allowed` plus one reason: no consent, withdrawn, suppressed (do-not-contact list
  or "opted out of everything"), quiet hours, avoided day, weekly marketing limit, invalid or
  missing number or email, or DND check needed.
- Consent is **append-only**: each grant or withdrawal is a new `consent_records` row with how
  and when it was given (source and evidence text) and who recorded it. The latest row per
  channel and purpose wins. The app role has no UPDATE or DELETE right on that table.
- Quiet hours are checked in India time. The company may make them stricter but never wider
  than 09:00 to 21:00 (the stricter of company and legal rules always wins).
- **National do-not-disturb registry:** an interface (`DndRegistry`) with one implementation
  today, "not configured". It blocks MARKETING calls and SMS to numbers that were not checked
  in the last 30 days. SERVICE messages and WhatsApp/email are not affected. A real provider is
  connected later (owner's choice of provider) without changing any caller.
- **Imports and website forms record consent explicitly.** A CSV consent column means: "yes" or
  "service" grants SERVICE on all four channels; "marketing" grants SERVICE and MARKETING; empty
  or "no" grants nothing. The importer must type where the column came from (evidence). A
  website form grants SERVICE on all channels with the exact checkbox text and version shown.

## Consequences

- Marketing calls and SMS stay blocked until a DND provider is connected; this is deliberate.
- Withdrawal applies immediately to every module, because there is only one check.
