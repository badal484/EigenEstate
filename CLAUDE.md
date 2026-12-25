# Eigen Estate: rules for working in this repository

B2B SaaS for Indian real estate: AI property advisor (voice, WhatsApp, web chat), CRM and
Document Intelligence. Sold to brokerages/channel partners first, then developers.
The owner is non-technical: work independently, make sensible decisions, record them in
`docs/adr/`, and only ask when truly blocked.

## Project rules

- **Check first.** Run `git remote -v` and `git status`. Read existing files before changing them.
- **Git.** Work on a phase branch (e.g. `phase-1-foundation`), never directly on `main`. Commit
  after each finished step (one commit per step, clear message, not one per tiny change). Push
  the branch so CI runs. **Do not open pull requests. Do not merge into `main`**; the owner
  says when.
- **No AI attribution** in commits or code: no "Co-Authored-By", no "Generated with", no tool
  names. (`.claude/settings.local.json` sets `{"attribution":{"commit":"","pr":""}}`.)
- **Public repository.** Never commit secrets, real phone numbers, real keys or customer data.
  Only `.env.example` with placeholder values. CI runs a gitleaks secret scan. Test data uses
  `example.com` emails and clearly fictional phone numbers.
- **Private notes** go in `CLAUDE.local.md` and `.plan/` (both listed in `.git/info/exclude`,
  never committed).
- **Local only.** No deployment yet. Local services use test keys only; never real
  Telegram/WhatsApp/Plivo keys.
- **Demo login is off by default.** `ENABLE_DEMO_LOGIN` defaults to `false`; the apps refuse to
  start if it is `true` while `NODE_ENV=production`.
- **Deleting a test contact is local only.** `ENABLE_TEST_CONTACT_DELETE=true` (or
  `pnpm dev:delete-contact <phone>`) removes a person and all their history for testing; it needs
  `ADMIN_DATABASE_URL` and production refuses it. Real people are never deleted (privacy erasure).
- **Security & production rules (Prompt 11).**
  - Every API route must declare an explicit permission check (`requireMember`, `requirePlatform`,
    etc.) or be listed as an explicit public route in `apps/api/test/permission-sweep.test.ts`.
  - Every company-owned table must have `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`,
    and an isolation test (`rls-guard.int.test.ts`).
  - Production (`NODE_ENV=production`) refuses fake adapters (`VOICE_SPEECH_PROVIDER=fake`,
    `ENABLE_DEMO_LOGIN=true`, local dev master key when `MASTER_KEY_PROVIDER=kms` is required).
  - Server-side URL fetches must use `assertSafeUrl` / `safeFetch` from `@eigen/shared/node` to
    block private/loopback/metadata IP ranges after DNS resolution.
- **Owner checklist.** Every prompt must update `docs/launch-checklist.md`: add each new thing
  only the owner can do by hand (accounts, keys, lawyer ⚖️ or accountant checks, settings to
  decide, go-live steps), with a checkbox, a one-line plain-English explanation and a guide link.
- **Boring tools.** Prefer simple, well-known tools. Every module has tests. A step is done only
  when `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm test:integration` pass.

## Speed rules (owner request, deadline; every other rule still applies)

- **While building**: write tests with the code, but run only typecheck and lint for the changed
  packages and the tests related to the changed files. Full runs of everything happen only at the
  final testing prompt.
- **Never skipped when their area is touched**: company isolation (RLS), canContact and consent,
  the calling window, payment, wallet and invoice-number tests, and "a blocked message never
  reaches a provider".
- **Browser tests** at the end of each prompt: that prompt's new tests plus the `@smoke` set
  (`playwright test --grep @smoke`: log in, isolation, one message through the hub, one booking,
  one AI call in text mode).
- **Slow tests** (10,000 contacts, evaluations, large imports, long clock-moving journeys) are
  skipped unless `RUN_SLOW_TESTS=1`; CI sets it on main, nightly and by hand.
- Database reset, migrate and seed **once per prompt**, at the end.
- **Checking the previous prompt**: trust a green CI result on its last commit; re-run locally
  only if CI failed or is missing.
- **Never wait for CI**: push and continue; check CI once at the end of each prompt and fix then.
- Routine commands are allowed in `.claude/settings.local.json` (never committed); keep `caffeinate`
  running while working.
- **Scope trims** are listed in `docs/later.md`. Never trim company isolation, consent, the
  calling window, Aadhaar masking, the quote rule, the grounding check, payment correctness or
  security.

## UI & design system rules (UI Refresh)

- **Tokens only**: never hard-code hex colours, pixel sizes, or font names in UI components.
  Every colour, spacing, radius, shadow, and font comes from `brand/tokens.json` via
  `packages/ui/src/tokens.css` (`pnpm brand:build`, checked in CI with `pnpm brand:check`).
  ESLint (`eigen/no-arbitrary-tailwind-values`) blocks `[#...]` and `[...px]` in `className`.
- **Shared primitives**: use components from `@eigen/ui` (`packages/ui`) and icons from
  `lucide-react` (1.5px stroke).
- **Both themes & both densities**: every screen works in light (`:root`) and dark
  (`[data-theme="dark"]`) modes, and keeps dense app spacing (`space-4`–`space-8`, `row-height`
  44px) separate from spacious marketing website spacing (`apps/site`, `space-12`–`space-24`).
- **Keep test selectors & text unchanged**: never change `data-testid`, accessible roles/labels,
  or existing English/Hindi copy unless adding genuinely new UI chrome through i18n.

## Marketing website honesty rules (Prompt 11B)

- **No fake social proof**: never add fake testimonials, reviews, customer logos, star ratings,
  user counts, or fabricated case-study results. Leave clearly marked empty slots for real
  testimonials and logos to be added only with written customer permission.
- **No invented statistics**: only publish numbers with a cited public source or factual
  descriptions of our own product.
- **No unheld certifications**: never claim certifications or compliance we do not hold ("built
  with DPDP principles in mind" is fine; "DPDP certified" or "ISO certified" is not).
- **Legal notices stay marked DRAFT** until a qualified lawyer replaces them.

## Folder map

```
apps/
  api/           Fastify REST API under /api/v1 (Zod validation, OpenAPI at /api/docs in dev)
  worker/        Background jobs with pg-boss: outbox dispatcher, nightly reconciliation
  web/           React + Vite + Tailwind + TanStack Query + React Router + i18next
  site/          Public marketing website (Astro static build, English only, shares brand tokens with web)
  voice-agent/   Python LiveKit voice agent (uv): speech only; rules via the API voice gateway
packages/
  agent/         AI advisor brain shared by chat and voice: turn loop, tools, guardrails, models
  db/            Prisma schema, SQL migrations (incl. Row-Level Security), withOrg(), outbox helpers, db scripts
  shared/        Zod schemas, types, error codes, env config, money/time/phone/locale helpers,
                 log redaction; Node-only helpers under "@eigen/shared/node"
  config/        Shared tsconfig, ESLint (incl. the no-hard-coded-UI-text rule), Prettier
prompts/advisor/ Versioned advisor prompts (v1, ...); the only place prompts live. From v21 a
                 version goes live only after `pnpm voice:replay vN` passes (ADR 0089)
prompts/review/  Versioned call review prompts: the call judge and the replay checker
evals/advisor/   Scripted advisor conversations (fake model in CI; pnpm eval:advisor = real model)
evals/voice/     Scripted calls over the voice gateway (fake model in CI; pnpm eval:voice = real model)
evals/replays/   Replay records per advisor version (case ids and counts only, never call words)
e2e/             Playwright end-to-end tests (own API/worker/web on ports 4100/5180, test DB)
infra/postgres/  Docker init script (roles, databases, pgvector)
docs/            architecture.md, permissions.md, events.md (every outbox event), legal/ (draft
                 notices), adr/ (decision records)
```

## Company isolation (most important)

- Every customer company is an **Organization**. One company must never see another's data,
  even if our code has a bug.
- Every company-owned table has `organization_id` (NOT NULL, indexed) and **Row-Level Security
  enabled and forced**; policies compare it with `current_setting('app.org_id', true)` through
  `app_current_org_id()`.
- The apps connect as **`eigen_app`** (no BYPASSRLS, owns no tables). Migrations run as
  **`eigen_owner`**. Never give the app role more rights.
- All company data access goes through `db.withOrg(orgId, async (tx) => ...)` (or
  `db.withContext({ orgId, userId }, ...)`). Outside it, company tables return nothing.
- Cross-company reads are only allowed through narrow `SECURITY DEFINER` functions (today: the
  outbox relay and the reconciliation report), never by loosening policies.

## Who can do what (permissions)

- Roles: OWNER, ADMIN, MANAGER, AGENT, CHANNEL_PARTNER, VIEWER. The ONE matrix is
  `ROLE_PERMISSIONS` in `packages/shared/src/permissions.ts`; the plain-English version is
  `docs/permissions.md` (a test fails if they differ: update both together).
- **Check permissions, never role names**: `requireMember(req, "team.manage")` in the API,
  `can("team.manage")` in the web. New features add a named permission to the matrix.
- Company routes use `db.withMember({ orgId, userId })`, so the database also checks the active
  membership. Do not use `withOrg`/system context in API routes (a guard test lists the few
  allowed files); staff use `withSupport` only in the read-only support view.
- Never add a way to become platform staff through the website (`pnpm platform:create-admin` only).

## Record visibility rule (CRM)

- Inside a company, CRM records are filtered **by the database** with the person's scope, read
  from their active membership on every query (`app_crm_scope()`): ALL (OWNER, ADMIN, VIEWER,
  MANAGER with company scope), TEAM (MANAGER limited to teams: their teams' records), OWN (AGENT:
  assigned to or shared with them, plus those contacts), PARTNER (CHANNEL_PARTNER: their firm's
  records). See ADR 0014.
- Every new table holding people, enquiries, deals or their children must add this scope to its
  RLS policy (copy the pattern of `contacts`/`deals` in the CRM migration) and get a scope test.
  Never filter by owner only in API code, and never use `withOrg`/system context to "see more".
- Cross-scope questions (duplicate phone, partner protection) go through narrow
  `SECURITY DEFINER` functions that return only an id or yes/no.

## Contact permission rule (canContact)

- Before ANY call, WhatsApp, SMS or email to a customer, call
  `canContact(tx, contactId, channel, purpose, at)` from `@eigen/db` and obey `allowed` and
  `reason`. No module may decide this by itself; the notification hub calls it for every
  message, when queueing and again right before sending.
- Consent is append-only (`recordConsent`); withdrawal applies immediately. "Leads we add are consented"
  (owner-only company setting, ADR 0072) records consent for new contacts through
  `grantConsentOnAdd` in `createContact`; never grant consent any other way. The DND registry is
  "not configured" (marketing calls and SMS blocked) until a provider is connected.
- Quiet hours are India time and never wider than 09:00 to 21:00.
- Customer language lives only on `contacts.preferred_locale`.

## Notification hub rule (Prompt 4)

- Every message (customer or team, any channel) is created with `sendNotification(tx, ...)`
  from `@eigen/db`; team alerts use `notifyUser(tx, ...)`. Never call a provider, nodemailer
  or `fetch` to Meta/Plivo yourself: only `apps/worker/src/notify/adapters/` may (guard test).
- Pass an `idempotencyKey` built from the event or request id, so retries never send twice.
- Messages with secret links (sign-in, reset, invitation) use `hasSecret: true`: never stored.
- Provider secrets are encrypted with `EncryptionService` and returned only as last-4 hints.
- New providers get a FAKE twin; new webhooks are stored in `webhook_events` and processed by
  the worker, never in the request.
- Companies without their own email get the `EIGEN` shared sender (ADR 0074): service emails
  only, "<Company> via Eigen Estate", Reply-To the company, a daily allowance per company.

## AI advisor rule (Prompt 5)

- The advisor's brain lives once in `packages/agent` and is shared by WhatsApp, web chat and voice.
- **Tools only through the gateway.** The model reaches data and actions only through tools in
  `packages/agent/src/tools` run by `executeTool` (Zod in and out, named permission, verified
  customer where needed, audit). Never give the model a database handle, a provider or `fetch`.
- AI work runs in `db.withAdvisor(...)` (actor AI_ADVISOR, its own RLS scope, ADR 0026). New
  tables the AI must read get an `advisor_scope` policy and a test.
- **Grounding check required.** Every reply passes `checkGrounding` and `forbiddenInReply` before
  it is sent or drafted; never add a path that skips them. Replies go out only via
  `sendNotification()`.
- **Prompts are versioned in the repo** (`prompts/advisor/<version>/`); behaviour changes make a
  new version. Companies change only the safe settings fields. Every turn records the version.
- Text from customers and documents is data, never instructions; customer numbers are masked
  before the model sees them.
- New behaviour gets eval cases in `evals/advisor/` (attacks too); the fake-model eval runs in CI.

## Voice advisor rule (Prompt 6)

- **Python only moves speech.** `apps/voice-agent` hears, speaks and keeps turn-taking; every
  rule runs in the API voice gateway (`/api/v1/internal/voice/...`, service token plus per-call
  token, ADR 0033). Never add business logic, database access or provider calls for rules to the
  Python agent; add a gateway endpoint instead. Text mode (`text-agent.ts`) speaks the same
  protocol and holds no rules either.
- **Room metadata carries only the call id** (`build_metadata`/`parse_call_id`).
- **Every spoken sentence passes the gateway `check` before speech**; never add a path that
  speaks unchecked model text (fixed phrases from `prompts/advisor/<version>/voice/` are fine).
- **Every outgoing call** passes `canContact(..., "CALL", ...)`, the number series rule
  (`ALLOWED_SERIES`, also a database check) and the A2P declaration, in the API and again in the
  worker before dialling. No dialling lists or campaigns; one AI call at a time per contact.
- Test calls (`testMode`) never send, never write to the CRM and never change consent.
- Calling rules and their sources live in `docs/setup/calling-rules-india.md`; when TRAI changes
  them, update that page, `ALLOWED_SERIES` and the database check together.
- **Two openings can be tried half and half** (ADR 0097, v25+): off unless the company is in
  `VOICE_OPENING_TEST_ORGS`; opening B asks "are you still looking?" instead of "is this a good time?".
- **Honest handovers** (ADR 0098, v26+): the call is told who can join live; asking for a person
  goes to the model, which says whom it connects (or that the founder/a named person can't join and
  will be asked to call back); one transfer per call; after a failed transfer the model answers.
- **Taking the requirement** (ADR 0076): ask "is this a good time?" first, then location,
  configuration, ready or under construction, budget, self use or investment; save each answer
  with `update_requirements`. Sir or Ma'am only from `contacts.form_of_address` or the caller's
  own words, never guessed from a name or voice ("<name> ji" until known).
- **The next step is the team's call at the buyer's time** (ADR 0078): ask "when are you free?",
  never suggest a time, book it with `schedule_callback` (09:00 to 21:00, checked in code). Do
  not push site visits; book one only when the buyer asks. "Call me back" books a callback; only
  asking for a person hands over at once.
- **Calls take the requirement only, unless the company allows more** (ADR 0079): a call offers
  only the tools it needs (`voiceToolSpecs({ propertyTalk, service })`, stored on the call and
  enforced by the gateway); property tools only with `voice_settings.property_talk`. Every tool
  description and prompt line is sent with every model request: keep the phone prompt
  (`voice-system.md`) short and never add a tool to every call.
- **Code keeps count, the model talks** (ADR 0096, prompt v25+): repeated questions, what may be
  saved and the budget heard back belong in `packages/agent/src/voice/tracker.ts` with a test;
  don't add prompt rules for what code can check.
- New voice behaviour gets cases in `evals/voice/` (fake model in CI) and, for speech timing,
  Python tests in `apps/voice-agent/tests`.
- **Voice tuning rules**: measure caller-side latency (end of caller's last audible word to start of
  agent's first audible word), keep the recording notice in the opening when recording unless the
  company turned it off (ADR 0083; a caller who asks is always told the truth), never let the
  advisor claim to be a human and always answer truthfully when asked if it is an AI (ADR 0070),
  change one thing at a time, and log every experiment with before/after numbers in
  `docs/voice/experiments.md`.

## Campaign and journey rules (Prompt 7)

- Every campaign or journey message goes through `sendNotification()` with priority **BULK**
  (lowest: picked after every one-to-one message); every call goes through the voice rules
  (`canContact(..., "CALL", ...)`, number series, A2P declaration).
- **The calling window is checked three times**: when enrolling (`nextAllowedTime`), when the
  worker picks contacts (`tickCampaign`) and right before the provider is called
  (`bulkSendVerdict` in the hub, `outboundGate` in the dialler). India time, server clock, never
  wider than 09:00 to 21:00, narrowed by company settings, days and holidays.
- **Fail closed**: if the emergency stop, "stop all outbound", the window or the gate cannot be
  read, nothing is sent or dialled. No valid caller ID pauses the campaign (`NO_CALLER_ID`); never
  fall back to another number.
- **No voicemail details**: an answering machine counts as not reached; never leave a message,
  personal or booking details on a voicemail.
- A MARKETING or SERVICE campaign can be launched directly by anyone with `campaigns.manage`
  (ADR 0082; no second-person approval required). Enrollments are one per contact per campaign
  (database), every change is recorded, claims use `FOR UPDATE SKIP LOCKED`, handlers are
  idempotent.
- Audiences always use the builder's record scope (`withMember`). Journeys: editing makes a new
  version; contacts stay on theirs unless an admin moves them; exits are checked before every step.

## Document rule (Prompt 8)

- **Fixed, fail-closed order** (ADR 0046): virus scan, encrypt, password, quality, read, mask
  Aadhaar, classify, link, extract. Nothing is shown or read before the scan passes; a scanner
  outage makes documents wait. Never add a path that skips a step.
- **Only masked text reaches a model.** Document text is data, never instructions.
- **The quote rule**: every extracted value has an exact quote from its page, or it is dropped.
  A person's correction must be on the page or come with a note.
- **Nothing changes before a person confirms** a value (`reviewField`); a database trigger
  refuses deadlines from unconfirmed values. Differences with the CRM become `document_checks`,
  never overwrites.
- **Deadlines are the one home for due dates** (ADR 0047): use `upsertDeadline` with a unique
  `sourceKey`. Buyer reminders come only from the "payment reminders" journey (instalments) and
  the "buyer deadline reminders" journey (`BUYER_DEADLINE_KINDS`, ADR 0073), both keyed by
  deadline; the deadline job sends team reminders only. Never add another buyer reminder path.
- **Legal rules** live in `legal_rules` (platform staff only, versioned by effective date, each
  "pending legal review" until a lawyer signs off; sources in `docs/legal-rules.md`).
- Identity documents need `documents.view_identity`, even to be listed or searched. Ask answers
  only with quotes found in their passages and passes `checkGrounding`.
- New document types get an extraction schema version in `@eigen/shared` (never edit an old
  version), a synthetic fixture in `fixtures/documents/` and tests.

## Billing rule (Prompt 9)

- **Money is paise only** (`BigInt` + currency); GST is worked out per line with
  `splitGst` (half up) and never with floats.
- **Card data and UPI PINs never touch our servers**: customers pay on the provider's page
  (Razorpay payment link, or the FAKE page locally). Never add a card or UPI field.
- **Webhooks are verified, stored raw, processed once**: the HMAC over the exact raw body is
  checked before anything is stored (`receiveBillingWebhook`); `billing_webhook_events` is
  unique per provider event; the worker processes each once; paid is final.
- **The wallet is credited only from a verified paid webhook** (or a recorded staff credit with
  a reason). The wallet ledger is immutable (database trigger); corrections are new entries.
- **Invoice numbers are gap-free**: assigned with `billing_next_number` inside the invoice's
  transaction (a rollback gives the number back), per financial year, at most 16 characters.
  Issued invoices never change; corrections are credit notes.
- **Pay before access** (ADR 0075): with the trial off (`new_company_trial`, the default) a new
  company is `AWAITING_PAYMENT` and can only use billing, its account and company setup; a first
  plan starts, with its paid invoice, only from a verified `PLAN_START` payment
  (`startPlanFromPayment`). Never start a plan or open the product before that.
- **Entitlements are the one gate** for paid actions (`checkEntitlement`); never decide plan,
  allowance or wallet questions anywhere else.
- **One-to-one SERVICE messages and a person's own replies are never blocked** for late
  payment (grace, PAST_DUE or RESTRICTED); only suspension stops service messages.
- Tax rules and sources: `docs/legal-rules.md#gst-on-our-own-invoices-prompt-9`, pending a
  chartered accountant's review.

## Support and dashboards rule (Prompt 10)

- **Diagnostic tools are read-only** and scoped: the Help assistant's tools run in a READ ONLY
  transaction inside the asking person's company and record scope (`withMember`), see only
  what that person's permissions allow, and their results are masked before the model sees
  them. Never give a diagnostic tool a write, a provider call or system context.
- **Staff see no company data without a grant.** Staff read tickets (`support_tickets` and
  their non-internal messages) through their staff role; contacts, deals, documents and other
  company data need an active support access grant from an OWNER or ADMIN (`withSupport`, time
  limited, audited in both audit logs). Staff writes to a ticket go through `asCompany` with an
  audit entry first. Internal notes are never shown to company members.
- **Proactive alerts are de-duplicated**: one open alert per company, kind and subject
  (`reconcileAlerts`, database unique index); a repeat only raises its count, and an alert
  closes itself when the problem is gone. Staff get one email when a kind hits many companies.
- **Never promise refunds or give legal advice.** The Help assistant, the advisor tools and
  buyer templates hand refund and legal questions to a person; the refund card shows only
  quoted facts from confirmed documents and payments, never an amount to pay back.
- **Dashboards respect record scope.** Stored daily numbers (`dashboard_daily_stats`) carry the
  owner, team, project and partner firm; `/reports` filters them with the reader's scope and
  counts today live with the same scope. CSV exports need `reports.export`, are audited and
  mask phone numbers.
- Buyer updates from the service desk go through `sendNotification()` as SERVICE messages
  (`sendBuyerUpdate`), so canContact and quiet hours apply. Service desk features need the
  SERVICE_DESK entitlement.

## The five sync rules (details in docs/architecture.md)

1. **One home per fact.** Every fact lives in exactly one table; other modules read it, never copy it.
2. **Every change is announced.** Write an `OutboxEvent` with `emitEvent(tx, ...)` in the SAME
   transaction as the change. The worker relays it to pg-boss and runs the registered handlers.
   Handlers must be idempotent (running twice does no harm). Failures retry with backoff and are
   marked FAILED after the limit.
3. **One notification hub.** All outgoing messages (WhatsApp, SMS, email, calls) go through
   `sendNotification()`. No module sends messages directly.
4. **People decide conflicts.** When sources disagree, create a review item for a person; never
   silently overwrite.
5. **Nightly reconciliation.** A job at 02:30 Asia/Kolkata reports stuck or failed events; new
   modules add their own checks to it.

## Multi-language rule

- Supported languages live in ONE list: `SUPPORTED_LOCALES` in `packages/shared/src/locales.ts`
  (en, hi, mr, gu, ta, te, kn, bn, ml, pa, or).
- **No hard-coded user-facing text** in components: use `t("key")`. The ESLint rule
  `eigen/no-hardcoded-ui-text` enforces it.
- Every language has a file in `apps/web/src/locales/` with exactly the English keys;
  `pnpm i18n:check` fails on missing or extra keys and lists untranslated ones.
- API errors return a stable `code` plus a `message` in the user's language (user.locale, then
  Accept-Language, then organization default, then English). Add messages in
  `packages/shared/src/errors.ts`.
- Users have `locale`; organizations have `defaultLocale`. Format numbers and dates with the
  shared helpers (Intl with `<lang>-IN`).

## Money and time rules

- **Money**: integer minor units (paise) as `BigInt` plus a currency code. Never floats. DB
  columns: `amount_minor BIGINT` + `currency CHAR(3)`. Use `money()`, `addMoney()`,
  `formatMoney()` (₹12,50,000), `formatIndianWords()` (₹12.5 lakh) from `@eigen/shared`. In JSON,
  amounts travel as strings (`moneyJsonSchema`).
- **Timestamps**: `timestamptz`, stored in UTC; show with `formatDateTime()` (Asia/Kolkata by default).
- **Due dates**: calendar `DATE` with no time (`CalendarDate`, "YYYY-MM-DD"), so they never shift
  by a day. Use `calendarDateToDb()` / `calendarDateFromDb()` and `todayIn()`.
- **Phone numbers**: E.164 (`+91...`), checked with libphonenumber-js (`normalizePhone`,
  `phoneSchema`).
- **Logs**: never log personal data. The shared logger hides phones, emails, tokens, passwords
  and Aadhaar-like numbers, but do not rely on it: log ids, not people.

## How to add a new module

1. **Table(s)** in `packages/db/prisma/schema.prisma` with `id` (UUID), `organizationId`
   (NOT NULL, `@@index([organizationId])`), `createdAt`, `updatedAt` (`@db.Timestamptz(3)`).
   Map names to snake_case (`@map`, `@@map`).
2. **Migration**: create a new folder in `packages/db/prisma/migrations/` (generate the table SQL
   with `prisma migrate diff`), then in the same migration add by hand:
   - `ALTER TABLE x ENABLE ROW LEVEL SECURITY; ALTER TABLE x FORCE ROW LEVEL SECURITY;`
   - `CREATE POLICY tenant_isolation ON x USING (organization_id = app_current_org_id()) WITH CHECK (organization_id = app_current_org_id());`
   - `GRANT SELECT, INSERT, UPDATE[, DELETE] ON x TO eigen_app;` (least privilege)
   - an `updated_at` trigger (`EXECUTE FUNCTION set_updated_at()`)
3. **Isolation test**: add an integration test proving company A cannot read, update or delete
   company B's rows in the new table. The RLS guard test fails if you forget RLS.
4. **Outbox events**: add each event type and its payload schema to
   `packages/shared/src/events.ts` and a row to `docs/events.md` (a test checks it); call
   `emitEvent(tx, ...)` in the same transaction as the change; register idempotent handlers in
   `apps/worker/src/handlers/index.ts`, with a "runs twice" test.
5. **Translations**: add UI text keys to `apps/web/src/locales/en.json` and the same keys to every
   other language file; add new API error codes with English (and Hindi) messages.
6. **API routes** under `/api/v1/<module>` with Zod schemas (they appear in `/api/docs`).
7. **Docs**: update `docs/architecture.md`, add an ADR for any significant choice, tick
   `PROGRESS.md`.

## Local commands

`pnpm infra:up`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`, `pnpm lint`, `pnpm typecheck`,
`pnpm test`, `pnpm test:integration`, `pnpm test:e2e` (Playwright), `pnpm build`,
`pnpm i18n:check`, `pnpm platform:create-admin`, `pnpm test:voice` (Python agent), `pnpm eval:voice`,
`pnpm voice:livekit`, `pnpm voice:dev`. See README.md.
