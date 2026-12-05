# 0045. Campaign trade-offs (what is deliberately not built yet)

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- **No dialling lists outside campaigns**: AI calls in bulk only through an approved campaign
  with all voice rules; still one AI call at a time per contact.
- **Promotional calls and SMS stay blocked** until a DND provider and a 140-series number are
  connected (Prompt 6 rule); a MARKETING voice campaign shows those contacts as blocked.
- **Costs are estimates** from the usage log (messages and calls); the provider's invoice is
  the truth. The budget pause uses the estimate.
- **No send-time optimisation and no multi-touch attribution** for now.
- **CSV lists match existing contacts only**; uploading a list never creates contacts or
  consent (consent must come from the customer; imports follow ADR 0018).

## Consequences

- Fewer features, but nothing that could send without consent, approval or the window.
