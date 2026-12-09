# 0076. Calls take the requirement the way the sales team does; Sir or Ma'am only when known

Date: 2026-12-09. Status: accepted. Prompt version v5. Builds on ADR 0070 (honest about being an AI).

## Context

The owner, who sells property on the phone, described how a good advisor takes a client's
requirement: "Hello sir, Sarvesh this side. Is it a good time to talk?", then **location**,
**configuration** (2 or 3 BHK), **under construction or ready to move**, the **tentative budget
for that configuration**, and **self use or investment**. Comparing it with the advisor:

- Lead calls never asked whether it was a good time; they went straight to the requirement.
- "Under construction or ready to move" had no field; possession timing was asked instead.
- "Self use or investment" was asked but thrown away: the tool had nowhere to save it, and an
  enquiry the advisor created was always marked "buy to live in".
- The call briefing looked for requirement fields that do not exist (`bhk`, `timeline`), so a
  known BHK never reached the advisor and it asked again.
- Sir or Ma'am was left to the model ("where natural"), so it could guess from a name or voice.

## Decision

- **The sales team's order** (prompt v5, chat and calls): area or city, configuration, ready to
  move or under construction, budget for that configuration (asked last and politely), then self
  use or investment. One question per turn; anything known or already said is skipped; a
  caller who gives the budget first is followed, not dragged back to the script.
- **Lead calls ask "Is this a good time to talk?" first.** Busy means: ask when to call back,
  repeat it, end warmly; no requirement question is squeezed in.
- **New requirement field `readiness`** (`READY_TO_MOVE`, `UNDER_CONSTRUCTION`, `EITHER`) in
  the enquiry requirement (JSON, versioned like every other field; the advisor only fills empty
  values, a different answer becomes a suggestion).
- **The purpose is saved, never assumed.** `enquiries.purpose_confirmed` says whether someone
  actually said it. Leads that arrive automatically (website, WhatsApp, calls, portals) get the
  default purpose with the flag off, so the advisor asks; existing such rows were set to off.
  The advisor sets an unconfirmed purpose; a purpose a person chose is never overwritten: a
  different answer becomes an enquiry suggestion (`field = "purpose"`) the owner accepts or
  rejects. A person editing the purpose confirms it.
- **Sir or Ma'am** lives on `contacts.form_of_address` (`SIR`, `MAAM`, or empty; checked by
  the database). Until it is known the advisor says "<first name> ji" (or "ji"). It **never
  guesses from a name or a voice**; it switches only when the caller's own words make it plain
  (in Hindi, Marathi or Gujarati the verb shows it: "देख रहा हूँ" / "देख रही हूँ"), and saves it.
  A saved value is never overwritten by the advisor; the team can set or correct it on the
  contact page. The English lead opening uses it ("Hi Rahul sir", "Hi Rahul ji").
- The after-call record extracts the same fields (readiness, purpose, form of address) under
  the same rules, and the call briefing now reads the real fields and lists what is still
  unknown in the team's order.

## Consequences

- The team can filter and read readiness and purpose; the next call starts with the right
  greeting and skips what is known.
- Five new voice test calls (`evals/voice/requirements.json`) check the order and what is
  saved in the CRM, including that nothing is guessed; the real-model run needs a model key
  (`pnpm eval:voice`).
- Only English and Hindi have lead-call openings; other languages use the normal opening.
