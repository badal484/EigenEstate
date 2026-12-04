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
- [x] **Prompt 2: Sign-in, teams and permissions** (branch `phase-2-accounts`)
  - Sign-up with email confirmation and recorded acceptance of the (draft) Terms and Privacy
    Notice; login, logout, forgot/reset password; server-side sessions with "My sessions"
  - Two-step login with authenticator apps (QR code) and recovery codes; can be required per
    company; always required for staff
  - Rate limits per IP and per email, account pause after repeated wrong passwords, CSRF
    protection, new-device emails
  - Company wizard (details with GSTIN/PAN/RERA checks, languages, invite team) and home checklist
  - Six roles with one permission matrix (`docs/permissions.md`); invitations, role changes,
    deactivate/remove, last-owner rule, ownership transfer, company switcher
  - Company admin: profile and logo, security settings, audit log with filters, data and privacy
    requests, support access grants
  - Staff area: companies list, company detail, suspend/reactivate, sign-ups, failed jobs,
    support view only with a grant; first admin via `pnpm platform:create-admin`
  - Database-enforced membership and support checks (RLS with `app_org_access_ok()`)
  - Emails (verify, reset, invite, new device, ownership, support access) sent by the worker from
    outbox events, in English and Hindi
  - All screens in English and Hindi, usable by keyboard and on mobile
  - Playwright end-to-end tests in CI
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
