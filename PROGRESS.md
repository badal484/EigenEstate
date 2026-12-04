# Progress

The project is built in 14 steps ("prompts"). Each step happens on its own branch and is merged
into `main` only when the owner says so.

- [x] **Prompt 1: Foundation** (branch `phase-1-foundation`)
  - pnpm monorepo (TypeScript strict): `apps/api`, `apps/worker`, `apps/web`, `packages/db`,
    `packages/shared`, `packages/config`, placeholder `apps/voice-agent`
  - Local services in Docker: Postgres 16 + pgvector, MinIO, Mailpit (`pnpm infra:up` / `infra:down`)
  - All configuration validated at startup; `.env.example` documents every variable; demo login
    off by default and refused in production
  - Company isolation with forced Postgres Row-Level Security, separate app and migration roles,
    `withOrg()`, integration tests proving isolation
  - Data rules: money in paise (BigInt) with Indian formatting and lakh/crore, UTC timestamps and
    calendar due dates, E.164 phone numbers
  - Transactional outbox, worker with pg-boss, retries with backoff, sample `organization.created`
    event and idempotent audit handler, nightly reconciliation at 02:30 IST
  - 11 languages configured (English and Hindi translated), translated API errors, lint rule
    against hard-coded UI text
  - API: health/ready, request ids, redacted structured logs, one error format, helmet, CORS
    allow-list, rate limits, body limits, OpenAPI docs in development
  - Web: layout with sidebar, header, language switcher, light/dark mode, accessible UI kit, home
    page showing API status
  - CI on every push: lint, typecheck, unit + integration tests, build, gitleaks secret scan
  - Docs: README, CLAUDE.md, architecture, decision records
- [ ] Prompt 2: Sign-in, teams and permissions
- [ ] Prompt 3: CRM core (contacts and leads)
- [ ] Prompt 4: Notification hub
- [ ] Prompt 5: Property inventory
- [ ] Prompt 6: Voice AI agent (Python LiveKit)
- [ ] Prompt 7: WhatsApp and web chat advisor
- [ ] Prompt 8: Advisor brain (matching and recommendations)
- [ ] Prompt 9: Document Intelligence
- [ ] Prompt 10: Site visits, follow-ups and tasks
- [ ] Prompt 11: Deals, bookings and commissions
- [ ] Prompt 12: Channel partner and developer portals
- [ ] Prompt 13: Reports and analytics
- [ ] Prompt 14: Production readiness (AWS Mumbai)

The names of Prompts 2 to 14 are the current plan (see docs/architecture.md) and may change.
