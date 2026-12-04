# Architecture

Eigen Estate is one TypeScript monorepo (pnpm workspaces) plus, from Prompt 6, a Python voice
agent. Everything shares one Postgres database. Company isolation is enforced inside Postgres
with Row-Level Security.

## Module map

```mermaid
flowchart LR
  subgraph Clients
    Web["Web app<br/>(React, apps/web)"]
    WA["WhatsApp / SMS<br/>(Prompt 4, 7)"]
    Phone["Phone calls<br/>(voice agent, Prompt 6)"]
  end

  subgraph Server
    API["API<br/>(Fastify, apps/api)"]
    Worker["Worker<br/>(pg-boss, apps/worker)"]
    Voice["Voice agent<br/>(Python LiveKit, apps/voice-agent)"]
  end

  subgraph Data
    PG[("Postgres 16 + pgvector<br/>RLS per company")]
    S3[("File storage<br/>MinIO locally, S3 Mumbai later")]
    Mail["Mailpit (local email)"]
  end

  Web -->|/api/v1| API
  WA --> API
  Phone --> Voice --> API
  API -->|withOrg + outbox in one transaction| PG
  API --> S3
  Worker -->|claims outbox events, runs handlers| PG
  Worker -.->|notification hub, Prompt 4| Mail
```

Shared code: `packages/shared` (types, Zod schemas, error codes, money/time/phone/locale helpers,
log redaction) and `packages/db` (Prisma schema, migrations, `withOrg`, outbox helpers).

## Company isolation

```mermaid
sequenceDiagram
  participant Code as API / worker code
  participant DB as Postgres (role eigen_app)
  Code->>DB: BEGIN
  Code->>DB: set_config('app.org_id', orgId, true)  -- like SET LOCAL
  Code->>DB: SELECT / INSERT / UPDATE ...
  Note over DB: RLS policies only match rows where<br/>organization_id = app.org_id
  Code->>DB: COMMIT (setting disappears)
```

- The app role `eigen_app` has no `BYPASSRLS`, owns no tables and has least-privilege grants
  (for example audit events are insert-only). Migrations run as `eigen_owner`.
- `FORCE ROW LEVEL SECURITY` applies the rules even to the table owner.
- Without a company set, company tables return zero rows and writes are refused.
- The worker needs to see new events from every company. It does that only through two
  `SECURITY DEFINER` functions (`outbox_claim_batch`, `outbox_problem_report`) that return ids,
  never payloads; handlers then run inside `withOrg(event.organization_id)`.
- `users` is global (one person can work for several companies), but a user row is visible only
  inside a company the person belongs to.
- Proven by integration tests in `packages/db/test/isolation.int.test.ts`; a guard test
  (`rls-guard.int.test.ts`) fails if a new table lacks forced RLS.

## The five sync rules

1. **One home per fact.** Every fact has exactly one home table. Other modules read it (via
   queries or the API), never copy it. If a copy is unavoidable for speed, it is a cache rebuilt
   from events, never edited directly.
2. **Every change is announced.** In the same transaction as a change, write an `OutboxEvent`
   (`type`, `organizationId`, `payload`, `idempotencyKey`, `status`, `attempts`). The worker:
   1. claims ready events (status PENDING to QUEUED) every couple of seconds,
   2. sends each to the pg-boss queue `outbox-dispatch`,
   3. runs every handler registered for the event type inside the event's company context, and
      marks the event PROCESSED in the same transaction,
   4. on error: rolls back, adds one to `attempts`, and retries with exponential backoff
      (10 s, 20 s, 40 s … up to 1 hour); after `OUTBOX_MAX_ATTEMPTS` the event is FAILED.

   Handlers must be **idempotent**: running twice must do no harm (use unique keys and skip
   duplicates). Events stuck in QUEUED (e.g. after a crash) are claimed again after 15 minutes.

3. **One notification hub.** All outgoing messages (WhatsApp, SMS, email, voice callbacks) go
   through a single notification hub (built in Prompt 4) that applies consent, quiet hours,
   language and templates. No module talks to a messaging provider directly.
4. **When sources disagree, a person decides.** If two sources give different values for the
   same fact (for example a price from a developer sheet and from a broker), the system never
   silently overwrites. It records a review item for a person to resolve.
5. **Nightly reconciliation.** The job `nightly-reconciliation` runs at 02:30 Asia/Kolkata. Today
   it reports failed outbox events and events waiting longer than `OUTBOX_STUCK_AFTER_MINUTES`.
   Each new module adds its own consistency checks here.

Built now: rules 2 and 5 (outbox, dispatcher, retries, reconciliation skeleton) plus the sample
event `organization.created`, whose handler writes one `AuditEvent` (tested to stay at one row
when run twice).

## Cross-cutting conventions

| Concern   | Convention                                                                             |
| --------- | -------------------------------------------------------------------------------------- |
| Money     | paise as BigInt + currency code; Indian formatting helpers; strings in JSON            |
| Time      | `timestamptz` (UTC); due dates as `DATE`; shown in Asia/Kolkata                        |
| Phones    | E.164, checked with libphonenumber-js                                                  |
| Languages | one list in `packages/shared/src/locales.ts`; web via i18next; API errors translated   |
| Errors    | `{ error: { code, message, requestId, details? } }` everywhere                         |
| Logs      | pino JSON, request id on every line, personal data hidden automatically                |
| Config    | every env variable validated with Zod at startup; `.env.example` documents all of them |
| IDs       | UUID v4 generated by Postgres or the app                                               |

## Planned modules (Prompts 2 to 14)

This is the expected order; each prompt may refine it.

| Prompt | Module                                      | Main contents                                                                                              |
| ------ | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| 1      | **Foundation** (done)                       | monorepo, RLS isolation, outbox + worker, i18n, API/web base, CI                                           |
| 2      | Sign-in, teams and permissions              | login (OTP/email), sessions, invitations, roles (OWNER…VIEWER), demo login behind `ENABLE_DEMO_LOGIN`      |
| 3      | CRM core: contacts and leads                | lead capture, duplicate detection, pipeline stages, assignment, activity timeline                          |
| 4      | Notification hub                            | one place for WhatsApp/SMS/email/in-app; templates per language, consent/DND, quiet hours, delivery status |
| 5      | Property inventory                          | projects, towers, units, pricing in paise, availability, media in S3, RERA numbers                         |
| 6      | Voice AI agent                              | Python LiveKit agent in Indian languages, call records and transcripts, hand-off to people                 |
| 7      | WhatsApp and web chat advisor               | conversations, AI replies, human takeover, lead creation from chats                                        |
| 8      | Advisor brain: matching and recommendations | buyer requirements, property matching with pgvector, explanations in the buyer's language                  |
| 9      | Document Intelligence                       | upload, OCR, data extraction, document Q&A with pgvector, review queue for disagreements (sync rule 4)     |
| 10     | Site visits, follow-ups and tasks           | scheduling, reminders via the hub, due dates as calendar dates                                             |
| 11     | Deals, bookings and commissions             | bookings, payment milestones, channel-partner commissions and payouts (money rules)                        |
| 12     | Channel partner and developer portals       | partner onboarding, lead sharing between companies with explicit consent, developer inventory feeds        |
| 13     | Reports and analytics                       | dashboards, funnel and agent performance, exports, more reconciliation checks                              |
| 14     | Production readiness                        | AWS Mumbai deployment, backups, monitoring, security review, data-protection (DPDP Act) compliance         |
