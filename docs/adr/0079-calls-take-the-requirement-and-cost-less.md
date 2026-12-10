# ADR 0079: Calls take the requirement only, with a short prompt and only the tools they need

Date: 2026-12-10. Status: accepted. Prompt version v7.

## Context

On a test call on 10 Dec, the buyer asked about Bangalore and the advisor offered a project in
Baner, Pune. Two things caused it: the city check treated "Bangalore" and "Bengaluru" as
different cities, and the call loaded the company's first projects whatever their city. When
the buyer said, annoyed, that Baner is not in Bangalore, the model handed them to a closed
office as "ANGRY", and the next reply was saved as a callback with no time.

The owner decided that, for now, calls only take the requirement; the team shares the options
on its own call, and site visits come later.

The same call cost ₹5.60 for the AI model for 109 seconds (80% of the call's cost). It used
206,430 input tokens for 7 replies, about 13,000 to 14,000 per request, for three reasons:

1. Every request sent the full chat rules plus the phone rules (29,139 characters).
2. Every request sent all 19 voice tool descriptions (11,459 characters).
3. Each turn ran two requests, so the caller never hears a pause while a detail is saved.

## Decision

1. **Prompt v7, phone only.** `voice-system.md` replaces "chat rules + phone rules" on calls:
   9,383 characters with the same safety rules, the requirement order, the callback close and
   the speech style. The chat prompt is unchanged from v6.
2. **The company decides whether calls talk about homes.** A new voice setting,
   `voice_settings.property_talk`, is off by default.
   - Off: `voice-qualify.md` fills `{{propertyRule}}`. The advisor never names projects,
     prices or areas, and says the team will call with options.
   - On: `voice-properties.md` fills it. The advisor gives at most two options, in the
     buyer's own city only.
3. **Only the tools the call needs.** `voiceToolSpecs({ propertyTalk, service })`:
   - A lead call gets four tools: update_requirements, schedule_callback, record_consent and
     handoff_to_human (3,773 characters).
   - Property tools come only with `property_talk`.
   - Service tools come only for a buyer with a booking, visit or open request, or on a
     service playbook.
   - The list is stored on the call (`briefing.toolNames`), and the gateway refuses any
     other tool.
4. **"Angry" is the caller's state, not the model's guess.** The gateway refuses
   `handoff_to_human` with reason ANGRY unless the caller's last words show anger, abuse, a
   complaint or a request for a person. The model is told to apologise and carry on.
5. **One name per city.** `cityKey` maps old and new names (Bangalore and Bengaluru, Bombay
   and Mumbai, ...) to one, so matching finds them.
6. **Cheaper model, honest cost.**
   - The voice model defaults to `gemini-3.1-flash-lite`, with 3.5 as the backup. Its price
     is $0.25 input and $1.50 output per million tokens, against $0.30 and $2.50 for 3.5
     (Google AI Studio pricing, checked 10 Dec).
   - Gemini's implicit cache reads (`cachedContentTokenCount`) are now recorded and priced at
     the cache rate, a tenth of the input price.

## Consequences

- A lead-call request is about 16,000 characters instead of about 44,000 (63% fewer prompt
  tokens). With the cheaper model, the AI cost of the 10 Dec call is estimated at about ₹1.6
  instead of ₹5.6, before any cache discount.
- Gemini 3 models cache a repeated prompt start from about 4,096 tokens. A v7 call's fixed
  start (system, persona, briefing and tools) is around that size and grows with the
  conversation, so later turns can be billed at a tenth.
- The two requests per turn stay, because the owner asked not to slow replies. Their cost
  falls with the prompt size and the cache.
- Test calls that talk about homes set `"propertyTalk": true` (25 cases); three new cases
  cover the 10 Dec call.
- When site visits come back, a company turns the setting on; no prompt change is needed.
