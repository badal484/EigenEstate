# 0070. Call openings no longer announce the AI; it still never pretends to be a person

- **Status:** Accepted (owner decision)
- **Date:** 2026-12-08
- **Changes:** the opening line of ADR 0033 / ADR 0068 (voice prompts v1–v3); prompt version v4

## Context

Until v3 every call opened with "Quick note, I'm an AI assistant and this call may be recorded".
The owner finds that this sounds like a legal notice rather than a person from the team, and asked
for openings like the ones human sales staff use on lead calls: the person's name and what they
enquired about. Leads often arrive with little data: sometimes only a name, sometimes only a
phone number.

## Decisions

1. **The opening does not announce the AI** (owner decision). It still says who is calling and
   from which company, and the recording notice stays whenever the call is recorded (DPDP notice;
   switch recording off in the voice settings to drop that sentence).
2. **The advisor never claims or pretends to be a human.** Whenever someone asks in any words
   ("are you a robot?", "आप इंसान हो?"), it answers truthfully that it is the company's AI
   assistant and offers a person. This is in `system.md` and `voice.md` (v4) and covered by the
   `v-obj-is-robot` and `v-obj-is-human-hi` voice evals. It must not be removed.
3. **Outgoing lead calls open from what the CRM really holds** (`leadOpening` in
   `@eigen/agent`): the first name only when it is a real name (`realFirstName`; a saved phone
   number, "Unknown" or "WhatsApp lead" counts as no name), the project of interest, else the
   BHK and area, and the portal the enquiry came from (`enquiries.source_detail`). Nothing is
   invented. English and Hindi have these pieces; other languages use the normal opening.
   When the name is known the call opens in two steps, as a person rings: only "Hello, am I
   speaking with Manan?" (`leadWhoLine`); after a short yes (`classifyWhoReply`) the gateway
   speaks the lead line as a fixed line (`SAY` action, no model). A "no"/wrong number, a bad
   time or a longer answer goes to the model, which shares nothing about the enquiry with a
   wrong person.
4. **No script.** The briefing tells the model what is "Still unknown" (name, area, size, budget,
   timeline, purpose); the v4 voice prompt asks it to learn these one at a time as the talk flows,
   reacting first, never as a form, and never re-asking anything known.
5. **"Talk to the advisor" as a chosen contact previews the outgoing lead call** (same opening
   and playbook), so the lead call can be heard from the browser at any hour. No phone call is
   made, so the 09:00–21:00 calling window is untouched; real calls still obey it.
6. WhatsApp and web chat are unchanged: the chat widget still says it is an AI assistant.

## Consequences

- ⚖️ Whether an AI call must announce itself up front is a legal question (TRAI's 2026 A2P rules
  require declaring automated calls to the telecom provider; DPDP notice duties apply in phases).
  The owner should ask the lawyer; going back is a one-line phrase change in a new prompt version.
- AI model providers' usage policies may require telling people they are talking to an AI;
  check the provider's current terms before switching models.
- The call quality score no longer deducts for a missing AI mention in the opening.
