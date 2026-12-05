# 0023. The AI advisor runs as a plain loop with swappable models

- **Status:** accepted
- **Date:** 2026-12-05

## Context

The advisor answers on WhatsApp and web chat now and on phone calls later (Prompt 6, Python). It
must call our own tools, follow our rules and be testable without a paid model.

## Decision

- All of the advisor's brain lives in one package, `packages/agent`: the turn loop, the tool
  registry, guardrails, prompt building, the grounding check and model adapters.
- A turn is a **plain loop**: send the conversation and tool list to the model, run the tools it
  asks for, send the results back, at most **6 tool rounds**, then check the reply. No LangGraph
  or other agent framework: the loop is about 100 lines we can read and test.
- **Model adapters** share one small interface (`ModelAdapter`): the Anthropic adapter (tool
  calling and streaming; model, effort and token limit from config) and FAKE models (a scripted
  one for exact tests and a rule-based one that runs the demo and the evaluation without a key).
- `ADVISOR_MODEL_PROVIDER=auto` uses Anthropic when `ANTHROPIC_API_KEY` is set, otherwise the
  FAKE model. Production refuses the FAKE model.

## Consequences

- Every test, the evaluation in CI and the local demo run with no key and no cost.
- Switching model or provider means writing one adapter.
- We maintain the loop ourselves (retries, limits, logging), which we prefer to hidden framework
  behaviour.
