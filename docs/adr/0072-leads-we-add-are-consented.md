# 0072. "Leads we add are consented": company-confirmed consent for new contacts

- **Status:** Accepted
- **Date:** 2026-12-09
- **Changes:** how consent is recorded for new contacts (Prompt 3 contact permission rule); a new
  permission `crm.consent.on_add` (owner only)

## Context

Every call and message checks `canContact`, which needs recorded consent per channel and
purpose. The owner found recording permission contact by contact too slow ("if the system has the
number, it has every permission") and asked to remove the check. Removing it would not remove the
risk: telecom complaints (TRAI TCCCPR) disconnect and blacklist the client's numbers whatever our
software does, WhatsApp bans numbers that message people who never opted in, and the DPDP Act
expects proof of consent. Brokerages also buy our product because their numbers stay safe.

## Decision

A company setting, **off by default**, on CRM settings > Contact rules: "Leads we add are
consented". Only the company OWNER can turn it on (`crm.consent.on_add`), and only by ticking a
confirmation that the people the company adds agreed to hear from it (API: `confirm: true`). Who
turned it on and when is kept on `crm_settings`.

While it is on, `createContact` (the one way contacts are made: upload, form, portal, partner, by
hand, inbound call or WhatsApp) calls `grantConsentOnAdd`, which records GRANTED consent for call,
WhatsApp, SMS and email, for service and marketing, through `recordConsent` as usual (append-only,
source "Company confirmed (leads we add are consented)", evidence naming the confirming user, the
date and how the contact was added).

Unchanged: `canContact` still decides every call and message; withdrawal ("don't contact me")
wins at once; suppressions, the DND registry for marketing calls and SMS, quiet hours (never wider
than 09:00 to 21:00 India time), weekly marketing limits, campaign approval and the calling window
all still apply. Contacts that existed before the setting was turned on are not changed. An
explicit "no" in an upload's consent column is kept (`consentOnAdd: false`).

## Consequences

- Uploaded, bought or typed-in leads can be called the same day with no per-contact clicks.
- The legal responsibility for the confirmation sits with the client company, with proof per
  contact. A lawyer should approve the confirmation wording before launch (launch checklist).
- Each new contact gets eight consent records and eight `consent.granted` events; a 10,000-row
  upload writes 80,000 of each. Acceptable today; batch it if imports become slow.
