# ADR 0090: "Just exploring" is not a no; options on WhatsApp as a soft next step

Date: 2026-12-16. Status: accepted (owner decision, from a human sales call).

## Context

The owner shared a recording of a human sales call: the buyer said "it's not a confirmed plan,
I was just exploring". The salesperson said "no issue, I can still give you options", asked the
rest lightly ("in case you're looking…"), asked the most the buyer would go up to, and offered
options on WhatsApp. The buyer asked for them and said he would arrange a visit himself.

Our advisor's only next step was a timed call from the team (ADR 0078), a bigger ask for an
unsure buyer, and it never asked for a top budget. The owner ruled out two things the
salesperson did: praising the budget ("that's a good budget": the advisor doesn't know what the
company has, and price depends on the area) and naming areas (the advisor never suggests areas).

## Decision

- Prompt v23: "just exploring", "no fixed plan" and "maybe later" are not a no. The advisor keeps
  it light, skips what the buyer can't answer, repeats the budget back without judging it, asks
  once for the most they'd go up to, and offers "our team can WhatsApp you a few options that
  fit this". It never promises there are options or describes any.
- **No new tool.** Every tool description goes with every model request, so the yes is one
  optional field on `update_requirements` (`optionsOnWhatsApp`). It announces `options.requested`;
  the worker gives the contact's owner (or the assignment rules' pick) one HIGH task due today,
  "Send options on WhatsApp: <name>", with the saved requirement, and tells them. One open task
  per contact.
- **The advisor sends nothing.** The person sends the options through the notification hub, so
  canContact and quiet hours apply as for any message. Test calls and the playground ask for
  nothing (same transaction, dry run).

## Consequences

- Undecided buyers leave the call with a next step they asked for, and the team knows what to
  send. Serious buyers still get the timed callback.
- Real model check before release (gemini-3.5-flash-lite, the exploring conversation): asks the
  top budget 4 of 8 (v22: 0 of 6), offers WhatsApp 6 to 8 of 8 (v22: 0 of 6), never judges the
  budget 8 of 8. The top-budget question is the weak spot to watch on real calls.
