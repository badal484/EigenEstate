# 0032. Smaller AI advisor decisions

- **Status:** accepted
- **Date:** 2026-12-05

## Decisions

- **Language** is detected per message from the script plus common Roman-Hindi words; replies
  match the style (Devanagari, Roman Hindi, Hinglish). An empty preferred language is filled;
  a different one becomes a suggestion for a person.
- **Costs:** every turn logs model, prompt version, tokens, cost in paise, time, tools, grounding
  result and handover reason (no personal data). Monthly budget per company: at 80% admins are
  alerted; at 100% new chats go to the team. Limits of 30 turns per conversation per hour and a
  maximum cost per conversation.
- **Verification:** web visitors verify by a 6-digit code (5 minutes, 3 attempts, rate-limited);
  on WhatsApp the sender's number is the verified phone. Booking and payment tools need it.
- **Prices** come only from the active price list and are always "indicative, subject to the final
  cost sheet".
- **Evaluation:** 83 scripted conversations (20 attacks) in six language styles run with the FAKE
  model in CI; `pnpm eval:advisor` scores the real model only when a key is present, never in CI.
- **Playground** runs every tool as a dry run inside a transaction that is rolled back, so it never
  sends or saves anything.
