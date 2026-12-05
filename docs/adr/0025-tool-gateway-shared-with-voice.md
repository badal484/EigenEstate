# 0025. One tool gateway, shared with the voice agent

- **Status:** accepted
- **Date:** 2026-12-05

## Decision

- Each tool is defined **once** in `packages/agent/src/tools`: name, description, Zod input and
  output, the permission it needs and whether the customer must be verified. `executeTool`
  validates input and output, checks permission and verification, runs inside the advisor's
  database scope (ADR 0026) and writes an audit record.
- The model never touches the database or a provider directly; it can only ask for a tool.
- The Python voice agent (Prompt 6) calls the same tools through an internal API
  (`/api/v1/internal/advisor`) protected by **two locks**: a service token
  (`ADVISOR_SERVICE_TOKEN`, compared in constant time) and a **per-call conversation token**,
  signed, valid for at most 2 hours, naming one company and one call. A token for one company
  cannot reach another.
- The same versioned prompts (ADR 0028) and the same knowledge search are served to voice.

## Consequences

- Rules are written once: chat and voice cannot drift apart.
- The voice agent needs the API running; it has no database access of its own.
