# 0029. Handover to a person and reply modes

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- **Handover triggers:** the customer asks for a person; the AI is unsure twice; legal, tax,
  complaint or refund topics; anger or abuse (after one warning); a deal above the company's
  value threshold; grounding failing twice; budget used up; a request no tool covers.
- On handover the assignment rules pick a team member (working hours respected), who gets an
  in-app alert with a 3-line summary, the customer's needs and the reason. The customer is told
  honestly when someone will reply.
- While a person owns the conversation the AI stays silent until someone presses "Give back to
  AI".
- **Reply modes per channel:** `AI_REPLIES` (sent at once), `AI_DRAFTS` (a person approves,
  edits or rejects each reply), `OFF`.
- WhatsApp: the AI replies only inside the 24-hour window and never starts a conversation.

## Consequences

- New companies can start in draft mode and switch to automatic replies once they trust it.
