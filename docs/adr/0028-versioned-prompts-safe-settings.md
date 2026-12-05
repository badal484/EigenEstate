# 0028. Prompts are versioned files; companies change only safe settings

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- Prompts live in the repository in `prompts/advisor/v1/` (system, persona, context,
  correction, with a `manifest.json`). A change of behaviour is a new folder (`v2`), reviewed
  like code. Every turn records the prompt version it used.
- Companies customise only **safe fields**: advisor name, tone, greeting, languages, working
  hours, topics to avoid and extra FAQs. These are length-limited, stripped of control text and
  placed as data in the prompt, never as instructions.
- The advisor introduces itself as an AI at the start and offers a person.

## Consequences

- Nobody can edit the core rules from the website. A company that needs different behaviour asks
  us for a new prompt version.
