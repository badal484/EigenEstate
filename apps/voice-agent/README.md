# Voice agent (placeholder)

This folder will hold the **Python LiveKit voice agent** (Prompt 6): the AI property advisor on
phone calls, in Indian languages.

Planned:

- Python project (managed separately from the pnpm workspace, which ignores this folder)
- Talks to the API under `/api/v1` with a service token; never connects to the database directly,
  so company isolation stays enforced by the API
- Call records and transcripts stored per company; outgoing calls and messages go through the
  notification hub (sync rule 3)
- Test/sandbox telephony keys only during local development

Nothing here runs yet.
