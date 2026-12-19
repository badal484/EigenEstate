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
log redaction), `packages/db` (Prisma schema, migrations, `withOrg`, outbox helpers), and
`packages/ui` (`@eigen/ui` design tokens generated from `brand/tokens.json` via `pnpm brand:build`
plus shared accessible React primitives used across `apps/web` and `apps/site`).

The public marketing website (`apps/site`) is a standalone Astro static site deployed to its own S3
bucket + CloudFront distribution (`infra/terraform/site.tf`) at the root domain, while the product
web app (`apps/web`) runs at `app.<domain>`. It submits demo requests to `POST /api/v1/public/leads`
and embeds the compiled `eigen-chat.js` widget against the platform "Eigen Estate" organization.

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

### Who is asking: four access contexts

Since Prompt 2 the database knows not only _which company_ but also _who_ is asking. Each
transaction sets `app.org_id`, `app.user_id` and `app.actor`:

| Helper (packages/db)                     | Actor     | Sees company rows when…                                                      | Used by                                 |
| ---------------------------------------- | --------- | ---------------------------------------------------------------------------- | --------------------------------------- |
| `db.withMember({ orgId, userId })`       | `member`  | the person has an ACTIVE membership in an ACTIVE company                     | every company API route                 |
| `db.withSupport({ orgId, adminUserId })` | `support` | the person is platform staff AND the company has an active support grant     | the read-only staff support view only   |
| `db.withUser(userId)`                    | `user`    | never (personal rows only: own profile, sessions, two-step settings)         | account routes                          |
| `db.withContext({ actor: "system" })`    | `system`  | always, for the given company (trusted code: worker, sign-up, invite accept) | worker handlers, seed, a few auth steps |

The policies call `app_org_access_ok()` (a `SECURITY DEFINER` function) to check membership or
the support grant, so a removed member, a suspended company or an expired grant loses access in
the database itself, even if API code forgot a check. A guard test fails if `withOrg`/system
context is used in API routes outside the few allowed files (`withOrg`: none; system context:
only Google sign-in and invitation acceptance).

Platform staff never read company tables directly. The companies list, sign-ups and failed jobs
come from narrow `SECURITY DEFINER` functions (`platform_*`) that return counts and ids, and
every staff action is written to `platform_audit_events`. Support views are also written to the
company's own audit log.

## Accounts and sign-in (Prompt 2; Google only since ADR 0063)

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API (via the web address)
  participant G as Google
  participant DB as Postgres
  B->>A: GET /auth/google/start?intent=signup&terms=accepted
  A-->>B: Set-Cookie eigen_oauth (signed: state, nonce, PKCE verifier; 10 min) + redirect
  B->>G: account chooser (code_challenge S256, state, nonce)
  G-->>B: redirect to /api/v1/auth/google/callback?code&state
  B->>A: GET /auth/google/callback
  A->>G: exchange code + verifier (safeFetch), verify ID token (keys, issuer, audience, nonce)
  A->>DB: find by google_subject, or link by verified email, or create (sign-up + consent)
  A-->>B: Set-Cookie eigen_session + redirect to next (or /two-step)
```

- **Google is the only way in** (ADR 0063): no passwords, reset links or email-confirmation links.
  Accounts are matched by `users.google_subject`; the first sign-in links an existing account by
  its Google-verified email, and a different Google account for that email is refused. "Log in"
  never creates an account; only sign-up (with the Terms and Privacy tick) does. Locally and in
  tests `GOOGLE_SIGNIN_PROVIDER=fake` shows a small page (`/fake-google`) where you type any
  email; production refuses it. Sign-in is rate-limited per IP.
- **Sessions** live in the `sessions` table; the browser holds a random token, the database only
  its SHA-256. A new token is issued after login, two-step and company switch.
  Sessions end after inactivity and after a maximum age (the stricter of the server setting and
  the company's security setting). "My sessions" lists and ends them.
- **Two-step login (TOTP)**: secrets encrypted with AES-256-GCM (`MFA_ENCRYPTION_KEY`); a code can
  be used only once; 10 recovery codes stored hashed. Companies can require it for owners and
  admins; platform staff must always use it.
- **CSRF**: signed double-submit cookie. Only `GET /auth/csrf` sets it; every POST/PUT/PATCH/DELETE
  must send the same value in `x-csrf-token`.
- **Links in emails** carry the token after `#`, so it never reaches server logs or other sites'
  `Referer` headers; the web app removes it from the address bar at once.
- **Emails** are sent only by the worker, from outbox events (`user.signed_up`,
  `member.invited`, `user.password_reset_requested`, ...). The table `email_deliveries` (unique per
  event, template and recipient) makes sending idempotent. Prompt 4 moves this behind the
  notification hub.
- **Permissions**: one matrix in `packages/shared/src/permissions.ts`, explained in
  [permissions.md](permissions.md). API routes check permissions, never role names.
- **Consent (DPDP)**: sign-up and invite acceptance record which versions of the Terms and Privacy
  Notice were accepted, and when (columns on `users`); the drafts are in [legal/](legal/).

## CRM (Prompt 3)

The CRM is the one home for people, properties and deals. Later modules (AI advisor, voice,
campaigns, documents, billing) read from it and listen to its events; they never copy its data.

| Area                  | Tables (home of the fact)                                                                                                                                          | Code                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Settings              | `crm_settings` (contact rules, hold hours, protection days, reminder time), `pipeline_stages`, `assignment_rules`, `teams`, `team_members`, `lead_capture_keys`    | `apps/api/src/routes/crm/settings.ts`, `lead-capture.ts`                             |
| Properties            | `projects`, `towers`, `units`, `price_lists` (versioned, append-only), `payment_plans`, `payment_plan_milestones`, `listings`, `crm_files` (media in file storage) | `routes/crm/properties.ts`, `packages/shared/src/crm/pricing.ts`, `payment-plan.ts`  |
| People                | `contacts` (the ONE home of a customer's language), `contact_phones` (unique per company), `contact_emails`, `record_shares`                                       | `packages/db/src/crm/contacts.ts` (create, duplicate check, merge)                   |
| Permission to contact | `consent_records` (append-only), `suppressions`, `dnd_checks`                                                                                                      | `packages/db/src/crm/consent.ts` (`canContact`)                                      |
| What they want        | `enquiries`, `enquiry_requirement_versions` (append-only), `enquiry_suggestions`, `enquiry_interests`                                                              | `packages/db/src/crm/requirements.ts`, `packages/shared/src/crm/matching.ts`         |
| Selling               | `deals`, `deal_contacts`, `site_visits`, `activities`, `crm_tasks`, `saved_views`, `holds`, `bookings` (frozen cost sheet and schedule)                            | `routes/crm/deals.ts`, `bookings.ts`, `packages/db/src/crm/units.ts`                 |
| Partners              | `channel_partner_firms`, `lead_registrations` and `attribution_evidence` (both append-only)                                                                        | `routes/crm/partners.ts`                                                             |
| Data in and out       | `import_jobs`                                                                                                                                                      | `packages/db/src/crm/imports.ts`, `routes/crm/data.ts` (export, search, home counts) |

### Who sees which record

Company isolation is the outer wall; record visibility is a second wall inside the same RLS
policies ([ADR 0014](adr/0014-record-visibility-in-the-database.md)). The database reads the
person's scope from their active membership on every query:

| Scope   | Who                                                                       | Sees                                                               |
| ------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| ALL     | OWNER, ADMIN, VIEWER, MANAGER (company scope), worker, staff with a grant | every record of the company                                        |
| TEAM    | MANAGER limited to teams                                                  | records owned by people in their teams, and their own              |
| OWN     | AGENT                                                                     | records assigned to or shared with them, and the contacts of those |
| PARTNER | CHANNEL_PARTNER                                                           | records sourced by or attributed to their firm                     |

Lists, search, export, bulk actions and home counts all go through the same policies, so they
cannot show more. Duplicate and lead-protection checks use narrow `SECURITY DEFINER` functions
that answer yes/no or return an id without showing the record.

### Contact permission

`canContact(contactId, channel, purpose, atTime)` is the single check every module must call
before calling, messaging or emailing a customer ([ADR 0015](adr/0015-one-contact-permission-check.md)).
It combines consent history, the do-not-contact list, the "opted out of everything" flag, quiet
hours in India time (never wider than 09:00 to 21:00), avoided days, the weekly marketing limit,
a valid number or email, and the national DND registry (not connected yet: marketing calls and
SMS are blocked until a provider is configured). The notification hub (Prompt 4) calls it for
every message.

### Units, holds and bookings

A unit's price comes from the newest price list in effect (base rate, floor rise, preferential
location charges, parking, other charges, GST), or from an audited override. Holds expire
automatically (worker, every minute). Booking locks the unit row, a partial unique index allows
one active booking per unit, and the cost sheet and payment schedule are frozen
([ADR 0016](adr/0016-no-double-booking.md)). Cancellation records reason, refund and date and
returns the unit to AVAILABLE or NOT_FOR_SALE.

### Leads in

- **Website forms:** public endpoint with per-company site keys limited to listed domains, rate
  limit and honeypot ([ADR 0017](adr/0017-website-lead-capture.md)).
- **Channel partners:** a registration is accepted unless the phone is already protected for
  another firm or the company within the protection window (default 60 days); the refusal never
  says who has it.
- **CSV import:** preview, mapping, dry run, confirm, then the worker runs it with progress
  ([ADR 0018](adr/0018-csv-imports.md)).
- **Assignment rules** give new leads without an owner to the first matching rule, taking turns.

Every change writes an outbox event; the full list is in [events.md](events.md).

### External CRM sync (design note)

Some companies keep another CRM (Salesforce, Zoho, LeadSquared...). Only the interface exists
today: `ExternalCrmAdapter` in `packages/db/src/crm/external-sync.ts`, with a `none` adapter
that sends and receives nothing. When a real adapter is added:

1. **Our confirmed facts go out.** A worker handler listens to outbox events (for example
   `contact.created`, `deal.stage_changed`, `booking.created`) and calls `pushFacts`. Pushes are
   keyed by event id, so a retried event never creates a duplicate on the other side.
2. **Outside changes come in only as suggestions.** A scheduled job calls `pullChanges(since)`;
   each change becomes a review item (for requirements: an enquiry suggestion) that a person
   accepts or rejects. Nothing from the other CRM overwrites our data silently (sync rule 4).
3. Ids from the other system are stored as a mapping, never as a second copy of the record.

## Notification hub (Prompt 4)

Every message that leaves Eigen Estate (WhatsApp, SMS, email, in-app; voice later) is created by
one function, `sendNotification()` in `packages/db/src/notify/send.ts`, and sent only by the
worker. See ADR 0020 to 0022 and the owner guides in [setup/](setup/).

| Area           | Tables (home of the fact)                                                                                 | Code                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Connections    | `channel_connections` (secrets encrypted), `organization_data_keys`                                       | `packages/db/src/crypto.ts`, `apps/api/src/routes/notify/channels.ts` |
| Templates      | `message_templates`, `template_versions` (one per channel, language and version; approval and DLT fields) | `packages/db/src/notify/templates.ts`, `routes/notify/templates.ts`   |
| Messages       | `messages` (in and out), `message_status_events` (append-only history), `messaging_settings`              | `packages/db/src/notify/{send,delivery,status}.ts`                    |
| Provider calls | `webhook_events` (stored once per body), `fake_provider_messages` (FAKE provider only)                    | `routes/notify/public.ts`, `apps/worker/src/notify/webhooks.ts`       |
| Inbox          | `conversations` (one per contact and channel), `conversation_notes`                                       | `packages/db/src/notify/inbound.ts`, `routes/notify/inbox.ts`         |
| Team alerts    | `in_app_notifications`, `notification_preferences`, `notification_digest_settings`                        | `packages/db/src/notify/in-app.ts`, `routes/notify/notifications.ts`  |

How one customer message travels:

1. A module calls `sendNotification(tx, { recipient, purpose, templateKey, variables, ... })`
   inside its own transaction. The hub takes an advisory lock on the idempotency key, skips
   duplicates, picks the language (customer, company default, English), and for each channel
   checks the connection, template approval (WhatsApp) or DLT match (SMS) and `canContact()`.
   Quiet hours and avoid days reschedule instead of blocking.
2. The message is stored with its rendered text as QUEUED or SCHEDULED (or BLOCKED with the
   reasons per channel), its first status event, and a `message.queued` event.
3. The worker (`notify.deliver`, plus a tick every `NOTIFY_POLL_INTERVAL_MS` for scheduled
   messages and retries) claims it, **checks `canContact()` again**, applies the per-connection
   rate limit and circuit breaker, and calls the channel adapter outside any transaction.
4. The result is recorded: SENT with the provider id (activity on the contact, usage event for
   billing), a retry later, or FAILED with fallback to the next allowed channel.
5. Delivery, read and failure reports arrive at `/api/v1/public/webhooks/{channel}/{connectionId}`,
   are checked with that connection's secret, stored once, and processed by the worker. Statuses
   only move forward. Incoming messages are linked to the contact (an unknown number becomes a
   new contact and enquiry), open the inbox conversation, and STOP-type words withdraw marketing
   consent at once.

The bell: `notifyUser()` writes `in_app_notifications`; a database trigger sends
`pg_notify('in_app_notifications', 'org:user')` (ids only), the API's notification bus wakes
that person's server-sent event stream, and the browser fetches its own list through RLS.

Development: every adapter has a FAKE twin (refused in production), messages it "sends" are
written to `fake_provider_messages` and `MESSAGE_FILE_DIR`, and the **message simulator**
(`/dev/simulator`) plays the customer and the provider and moves the company clock forward.

## AI advisor (Prompt 5)

The advisor's brain is built **once**, in `packages/agent`, and used by every channel: WhatsApp
and the web chat widget now, phone calls through the voice gateway (see Voice advisor below). See ADR 0023
to 0032.

```mermaid
flowchart LR
  WA["WhatsApp<br/>(message.received)"] --> Worker["Worker<br/>advisor.inbound"]
  Widget["Web chat widget<br/>(/widget/eigen-chat.js)"] --> API["API<br/>/public/advisor"]
  Play["Playground<br/>(dry run)"] --> API
  Voice["Voice agent (Prompt 6)"] -->|service token + call token| Internal["API<br/>/internal/advisor"]
  Worker --> Brain
  API --> Brain
  Internal --> Brain
  subgraph Brain["packages/agent"]
    Loop["runTurn: plain loop,<br/>max 6 tool rounds"] --> Tools["executeTool<br/>(Zod, permission, verified?)"]
    Loop --> Check["grounding + forbidden<br/>content check"]
    Loop --> Model["ModelAdapter<br/>Anthropic or FAKE"]
  end
  Tools -->|withAdvisor: AI scope in RLS| PG[("Postgres + pgvector")]
  Check -->|reply or draft| Hub["sendNotification<br/>(canContact)"]
```

| Area      | Tables (home of the fact)                                                            | Code                                                |
| --------- | ------------------------------------------------------------------------------------ | --------------------------------------------------- |
| Settings  | `advisor_settings` (safe fields incl. cities, modes, budget), `project_visit_slots`  | `routes/advisor/manage.ts`                          |
| Chats     | `advisor_sessions`, `advisor_messages`, `advisor_turns` (model, prompt, cost, tools) | `packages/agent/src/runtime/`                       |
| Knowledge | `knowledge_sources`, `knowledge_chunks` (pgvector, language, page)                   | `packages/agent/src/knowledge/`                     |
| Customers | `customer_verifications`, `widget_sessions`, `contact_suggestions`                   | `packages/agent/src/tools/customer.ts`, `public.ts` |
| Prompts   | files in `prompts/advisor/v1/` (versioned, never in the database)                    | `packages/agent/src/prompt/`                        |

One turn:

1. The customer's text is masked (`[PHONE_1]`, `[CODE_1]`; Aadhaar, card numbers and passwords
   removed for good) and the language is detected.
2. Budget, hourly turn limit, working hours, reply mode and human ownership are checked; a person
   who took over keeps the AI silent.
3. The model gets the versioned prompt, the company's safe settings and the tool list. Every tool
   call goes through `executeTool` inside `db.withAdvisor(...)`, so the database only shows the
   current contact and the company's public data.
4. The reply is checked in code: every number must come from this turn's tool results or
   knowledge, and nothing forbidden may be asked or promised. One retry with a note, then a safe
   fallback and a handover.
5. The reply (or a draft for a person to approve) goes out through `sendNotification()`, so
   `canContact()`, the WhatsApp 24-hour window and the hub's rules apply. The turn is logged with
   tokens, cost in paise, time, tools and grounding result.

Knowledge stays fresh through events: `knowledge.source_created`/`updated` re-index a file or
FAQ, and project and unit events rebuild the project knowledge. Customer one-time codes go through
the hub sealed with the company key and are erased once sent (ADR 0031).

## Voice advisor (Prompt 6)

Phone calls and microphone test calls use the **same brain** through the API's voice gateway
(ADR 0033 to 0038). The Python agent only moves speech; every rule runs in the API.

From prompt v25 the gateway also keeps count of each call (`packages/agent/src/voice/tracker.ts`, ADR 0096): which
questions were heard and answered, what may be saved, and a budget that waits until it is heard back.

```mermaid
flowchart LR
  Caller["Caller"] --> Plivo["Plivo (India numbers)"] --> LK["LiveKit room<br/>(metadata: call id only)"]
  Browser["Talk to the advisor<br/>(microphone)"] --> LK
  LK --> Agent["apps/voice-agent (Python)<br/>Sarvam speech, turn-taking,<br/>fillers, silence, live redaction"]
  Agent -->|service token + call token| GW["API voice gateway<br/>/internal/voice/calls/:id/..."]
  Text["Talk to the advisor<br/>(type)"] --> TA["text agent (same protocol)"] --> GW
  GW --> Brain["packages/agent: tools,<br/>sentence check, masking"]
  GW --> PG[("calls, call_turns,<br/>call_tool_uses, phone_numbers,<br/>voice_settings")]
  GW -->|call.ended| Worker["Worker: after-call summary,<br/>CRM update, retention, sweeps"]
  WorkerD["Worker: dialling"] -->|canContact + series + A2P| LK
```

| Area     | Tables (home of the fact)                                     | Code                                          |
| -------- | ------------------------------------------------------------- | --------------------------------------------- |
| Numbers  | `phone_numbers` (purpose, series, A2P declared, hours)        | `routes/voice/manage.ts`                      |
| Settings | `voice_settings` (voices, opening, recording, transfers)      | `routes/voice/manage.ts`                      |
| Calls    | `calls`, `call_turns` (text, checks, speed), `call_tool_uses` | `routes/voice/internal.ts`, `worker/voice.ts` |
| Webhooks | `webhook_events` (LiveKit and Plivo, signed, stored once)     | `routes/voice/webhooks.ts`                    |

One caller line: the agent sends the final transcript to `caller` (redaction, language,
don't-call, recording objection, handover signals, masking) → streams the model with the
gateway's prompt and tools → each tool via `tools/:name` (fillers after 0.7 s) → each sentence
via `check` before it is spoken → `agent` stores the spoken line with speed metrics. After the
call the worker writes summary, outcome and next step and updates the CRM through the normal
rules (test calls never touch the CRM). Outgoing calls ("Call with AI", callbacks) pass
`canContact`, the number series rule and the A2P declaration in the API and again in the worker.

**Taking the requirement (ADR 0076, prompt v5).** Lead calls ask "is this a good time to talk?",
then location, configuration, ready or under construction (`requirement.readiness`), budget for
that configuration and self use or investment (`enquiries.purpose`, with `purpose_confirmed`
telling a real answer from an automatic lead's default). Each answer is saved in the same turn
by `update_requirements` (and again from the transcript after the call) through
`saveCallFacts`: fill empty values only, a different answer becomes a suggestion. How to address
the caller lives on `contacts.form_of_address` (`SIR`, `MAAM` or empty = "<name> ji"), learnt
only from the caller's own words, never guessed.

**A call from the team at the buyer's time (ADR 0078, prompt v6).** After the requirement the
advisor asks when the buyer is free and books it with `schedule_callback` (09:00 to 21:00 India
time, 10 minutes to 14 days ahead, checked in code). The tool emits `callback.requested`; the
worker books one HIGH task with the exact time (`crm_tasks.due_at`) for the contact's owner or the
assignment rules' pick, with a one-line handoff note. The minute tick reminds the person 10
minutes before and tells owners and admins when it is still open 30 minutes after
(`crm_due_callback_alerts`). Site visits are booked only when the buyer asks.

## Campaigns and journeys (Prompt 7)

Bulk messages and AI calls to many contacts (campaigns) and automatic follow-ups (journeys),
built on the hub, `canContact` and the voice rules (ADR 0039 to 0045). Nothing new can send by
itself: every message still goes through `sendNotification()` and every call through the
voice dialler.

```mermaid
flowchart LR
  Builder["Builder<br/>(campaigns.manage)"] -->|draft, submit| C[("campaigns")]
  Approver["Second person<br/>(campaigns.approve)"] -->|approve: snapshot| C
  C -->|launch| Tick["Worker campaign tick<br/>(every 5 s)"]
  Tick -->|enroll in pages,<br/>builder's record scope| E[("campaign_enrollments")]
  Tick -->|window, stop all,<br/>emergency stop, auto-pause| Gate["outboundGate"]
  Gate --> Hub["sendNotification<br/>(priority BULK)"] --> Last["bulkSendVerdict<br/>right before the provider"]
  Gate --> Dial["voice dialler<br/>(canContact, series, A2P, caps)"]
  Events["CRM and hub events"] -->|triggers, exits| J[("journey_enrollments<br/>(on a version)")]
  J --> Hub
  J --> Dial
  Hub --> T[("outbound_touches")] --> Results["results and<br/>last-touch attribution"]
```

| Area      | Tables (home of the fact)                                                  | Code                                                         |
| --------- | -------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Audiences | `audiences`, `audience_members` (LIST)                                     | `routes/campaigns/audiences.ts`, `db/campaigns/audiences.ts` |
| Campaigns | `campaigns`, `campaign_enrollments`, `campaign_enrollment_events`          | `routes/campaigns/campaigns.ts`, `db/campaigns/engine.ts`    |
| Journeys  | `journeys`, `journey_versions`, `journey_enrollments`, `journey_step_runs` | `routes/campaigns/journeys.ts`, `db/campaigns/journeys.ts`   |
| Rules     | `outbound_settings`, `company_holidays`, `platform_controls`               | `routes/campaigns/outbound.ts`, `db/campaigns/gate.ts`       |
| Results   | `outbound_touches`, `booking_payments`                                     | `db/campaigns/results.ts`                                    |

- **Audiences** are filters or uploaded lists, always read with the **builder's** record
  scope (an agent's audience holds only their contacts; a builder who leaves makes it empty).
- **Calling window** for every campaign channel: 09:00 to 21:00 India time at most, narrowed
  by the company; checked when enrolling, when picking and right before sending.
- **Switches**: company "stop all outbound", platform emergency stop (staff only, fail
  closed), auto-pause on opt-outs, failures, complaints, quality and budget.
- **Journeys** keep each person on the version they entered; starters are installed OFF.
- **Nightly reconciliation** adds campaign checks (stuck enrollments, campaigns running past
  their end, journeys stuck waiting).

## Documents and deadlines (Prompt 8)

Documents arrive (upload, WhatsApp, email), are checked and read in the worker, and a person
confirms what was read before anything changes (ADR 0046 to 0049). Code: `packages/documents`,
API routes in `apps/api/src/routes/documents/`, worker jobs in `apps/worker/src/documents.ts`.

```mermaid
flowchart LR
  In["Upload, WhatsApp,<br/>email"] --> R[("documents<br/>(PENDING_SCAN)")]
  R -->|worker tick, one copy claims it| Scan["ClamAV scan<br/>(down: wait)"]
  Scan --> Enc["encrypt with<br/>company key"] --> Read["read pages<br/>(text layer, Sarvam, fake)"]
  Read --> Mask["mask Aadhaar<br/>(text and image)"] --> Class["type, split,<br/>link (uploader scope)"]
  Class --> Ext["extract values<br/>(exact quote or dropped)"]
  Ext --> Rev{"person reviews"}
  Rev -->|confirmed| D[("deadlines")]
  Rev -->|confirmed| B[("brokerage_items")]
  Rev -->|confirmed| K[("document_checks")]
  D --> Team["team reminders<br/>(notifyUser)"]
  D --> J["payment reminders journey<br/>(sendNotification)"]
```

| Area       | Tables (home of the fact)                                                  | Code                               |
| ---------- | -------------------------------------------------------------------------- | ---------------------------------- |
| Documents  | `documents`, `document_pages`, `document_chunks`, `document_activities`    | `documents/pipeline.ts`, `jobs.ts` |
| Extraction | `extraction_runs`, `extracted_fields`                                      | `documents/model.ts`, `review.ts`  |
| Deadlines  | `deadlines`, `legal_rules` (platform only)                                 | `documents/deadlines.ts`           |
| Deal view  | `document_checklists`, `document_checks`, `brokerage_items`                | `checks.ts`, `brokerage.ts`        |
| Evidence   | none: the pack is built on request; `evidence_pack.created` keeps its hash | `documents/evidence.ts`            |
| Settings   | `document_settings`                                                        | `routes/documents/documents.ts`    |

- **Fail closed**: nothing is shown or read before the virus scan passes; a scanner outage
  makes documents wait. Production refuses the fake scanner, local storage and placeholder keys.
- **Masking before the model**: only masked text reaches the extraction and Ask models (a test
  spies on the model). Identity documents need `documents.view_identity`, even to be listed.
- **The quote rule**: every value carries an exact quote from its page; a value whose quote is
  not on the page is dropped. A correction must be on the page or come with a note.
- **Deadlines are the one home for due dates** (ADR 0047). A database trigger refuses a
  deadline from a document value that no person confirmed. Buyer reminders come only from the
  Prompt 7 "payment reminders" journey, keyed `deadline:<id>`, so each reminder is sent once.
- **Ask** searches masked chunks (vectors and full text, company and record scope in the
  database) and shows an answer only when every quote is in its passage and every figure is in
  the quotes (`checkGrounding`), otherwise "the documents do not say".
- **Nightly reconciliation and the deadline job** (hourly, 08:05 to 20:05 India time) update
  statuses, send team reminders and escalate to people with `deadlines.manage`.
- **Retention** (nightly) deletes a document's files, page images, page text, search chunks and
  fields together:
  - identity documents after their keep-until date (`idRetentionDays`, 90 by default);
  - deal documents once `dealRetentionYears` (8 by default) have passed since the deal closed.
    "Closed" is its last stage change into WON or LOST, found by the narrow
    `documents_deal_retention_due` function.

  A small record stays (type, dates, `RETENTION_DELETED` with the reason), and files still used
  by a split part are kept.

- **Request from customer**: a missing or expired checklist item can be asked for with the
  `document_requested` template through the hub. The hub applies canContact and the customer's
  language, and the same request goes once a day. It needs `messages.send`.
- **Page allowance**: at 80% and 100% of the month's pages, people with `org.edit` get one team
  alert each (`notifyUser`, `checkPageAllowance`). The documents screen shows a banner from the
  same numbers, and at 100% new documents wait.

### OCR provider and personal data

**Outside providers receive masked pages only** (Prompt 8 follow-up, ADR 0050):

1. **Digital pages** are read from the PDF text layer on our own servers; Aadhaar numbers in
   that text are masked before anything else reads it. They are never sent out.
2. **Scanned pages and photos** first go through the **local pass** on our own server
   (`packages/documents/src/local-ocr.ts`). Tesseract (English and Hindi, self-hosted) reads the
   page ONLY to find:
   - Aadhaar numbers: 12 digits, the Verhoeff check, a keyword nearby;
   - Aadhaar QR codes (jsQR).
     Those areas are blacked out, and the page is re-encoded so nothing of the original file
     travels with it. Only that masked image goes to Sarvam.
3. **Identity-looking pages are never sent.** A page is identity-looking when it has:
   - the UIDAI / Government of India layout with an Aadhaar-shaped number;
   - an Aadhaar QR code; or
   - an Aadhaar-shaped number the local pass is unsure about (it passes the check with no
     keyword, or has a keyword but fails the check).
     Such a page is read by Tesseract here (method `LOCAL_OCR`). The document becomes IDENTITY,
     and the activity log records `KEPT_LOCAL` with the pages and reasons.
4. **Second safety net:** the text Sarvam returns is masked again, and any number it still finds
   is boxed on the page image.
5. **Fail closed:** without the local pass (`DOCUMENT_LOCAL_OCR`), scanned pages wait
   (`NO_LOCAL_OCR`). Production refuses to start without `DOCUMENT_LOCAL_OCR=tesseract`.

Tesseract reads Latin and Devanagari. Aadhaar letters and cards print the number in Latin
digits under an English/Hindi header, so the pass covers them in every state. Text in other
scripts is not needed for this pass; Sarvam reads it from the masked image.

Sarvam keeps jobs and their files for about **8 days**, and we found **no written "no training"
promise** (checked 5 December 2026, [Sarvam Document AI docs](https://docs.sarvam.ai/)).

- Before go-live, ask Sarvam for a written zero-retention, no-training agreement (launch
  checklist).
- Re-check their terms every six months.

Without a key, scanned pages are not read in production (`DOCUMENT_READER=none`).

### Page images and originals

Every page has a **masked page image** (`document_pages.image_key`, encrypted). Black boxes
cover every masked area, including those from the second safety net. The page's masked text
blocks and their boxes are stored with it (`blocks`), so the screen can highlight a quote on
the image.

The copy people view and download is **always generated** from those images, never the
original file. The unmasked original is deleted when anything was masked, unless the company
turned on "keep originals" with a reason.

Even then, only someone with `documents.view_identity` can open the original. Every such view
is written to the document's activity and the audit log.

## Billing (Prompt 9)

- **Package `@eigen/billing`**: payment providers (Razorpay payment links and a FAKE twin),
  webhook signatures and parsing, invoice PDFs, webhook processing. Database rules live in
  `@eigen/db` (`src/billing/`): plans, accounts, entitlements, usage, wallet, invoices,
  payments, dunning.
- **Plans** are versioned rows (`billing_plans`); a company is on one version until it changes.
  New companies start `AWAITING_PAYMENT` (no free trial, ADR 0075): only billing, account and
  company setup work until the first plan payment is confirmed; the plan and its paid invoice
  start from that payment. Staff can turn the 14-day trial with ₹500 credit back on
  (`new_company_trial`, ADR 0052). Viewers are never billed seats.
- **Entitlements** (`checkEntitlement`) is the one gate: plan features, monthly allowances
  (AI turns, voice minutes, document pages, campaign sends), the wallet floor and the account
  status. Callers: the notification hub (queue time and before sending), the AI turn loop,
  the dialler, the document pipeline and campaigns.
- **Usage** is recorded once per source event (`usage_records`, unique), from outbox events;
  80% and 100% raise `usage.limit_reached` once per meter and month.
- **Wallet**: an immutable ledger (`wallet_entries`). Messages are debited when queued and
  refunded if never sent. Marketing and bulk stop at zero; service messages may use the grace
  credit (₹200).
- **Payments**: a payment link per invoice or top-up; the customer pays on the provider's page.
  Webhooks are verified on the raw body, stored once (`billing_webhook_events`) and processed
  by the worker; paid is final.
- **Invoices**: GST tax invoices with gap-free numbers per financial year, fixed once issued,
  PDF stored encrypted with the company key; credit notes for corrections.
- **Dunning** (daily 02:10 India time): reminders on days 1, 3 and 5 after the due date;
  PAST_DUE from the day after; RESTRICTED after the grace days (paid actions stop; service
  messages and replies continue); restored at once when paid.
- **Screens**: Billing, Plans, Usage, Wallet, Invoices, Billing details; the staff Billing page.
  ADRs 0051 to 0054.

## Support and dashboards (Prompt 10)

- **Help centre**: articles in every language (`help_articles`, `help_article_translations`),
  searched by keywords plus embeddings (Voyage, or a fake model locally). 12 starter articles
  in English and Hindi are installed by `pnpm help:install` (create-only, never overwrites an
  edited article). Staff edit articles on the Help centre page.
- **Help assistant** (the "?" button): answers from articles and read-only diagnostic tools
  (why a message was not sent, connections, campaign state, document waiting, wallet) that run
  in a READ ONLY transaction in the person's own scope. Replies pass the grounding check; turns
  are paid by the platform, not the company's allowance. It never promises refunds or gives
  legal advice; it offers a ticket instead. ADR 0056.
- **Tickets**: from the form, the assistant (with its diagnosis attached) or email (dev
  simulator only). Clocks for first reply and resolution with one escalation step; staff
  queues, canned replies, merge, internal notes, live presence and "call me back"; access
  requests that a company OWNER or ADMIN grants or declines; attachments virus-scanned before
  download. ADR 0055, ADR 0057.
- **Proactive alerts**: a health check every 10 minutes looks for known problems (provider
  circuit open, WhatsApp quality, webhook failures, rejected templates, DLT mismatch, no caller
  ID, paused campaigns, call failures, slow voice, scanner down, stuck documents, low wallet)
  and keeps one open alert per problem. Staff get one email when a problem hits many companies.
- **Service desk** (after-sales for buyers): service requests by category with promised times,
  snag lists by room with a PDF, complaints flagged for a person, buyer updates through the hub
  as SERVICE messages, buyer satisfaction, and a refund card with quoted facts only. Buyers
  open and follow requests through the advisor tools `create_service_request` and
  `get_service_request_status`. Needs the SERVICE_DESK plan feature. ADR 0059.
- **Dashboards**: seven boards (leads, conversations, calls, campaigns, documents, service,
  billing) built from `dashboard_daily_stats` (built nightly at 01:30 India time, safe to
  rebuild) plus live counts for today, filtered by the reader's record scope. CSV export is
  audited; a weekly summary email goes on Monday 08:00 to those who turned it on. ADR 0058.
- **Incident banner**: staff post one platform-wide banner shown on every screen.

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
   through the notification hub (`sendNotification()`, built in Prompt 4) that applies consent,
   quiet hours, language and templates. No module talks to a messaging provider directly; a
   guard test enforces it.
4. **When sources disagree, a person decides.** If two sources give different values for the
   same fact (for example a price from a developer sheet and from a broker), the system never
   silently overwrites. It records a review item for a person to resolve.
5. **Nightly reconciliation.** The job `nightly-reconciliation` runs at 02:30 Asia/Kolkata. Today
   it reports failed outbox events and events waiting longer than `OUTBOX_STUCK_AFTER_MINUTES`.
   Each new module adds its own consistency checks here.

Built now: rules 2 and 5 (outbox, dispatcher, retries, reconciliation skeleton). Every event is
written together with its audit entry by `emitEvent()`; Prompt 2 adds account, company, team,
support-access and privacy events, and email handlers that are tested to send once when run
twice. Prompt 3 adds the CRM events ([events.md](events.md)), rule 4 for customer requirements
(suggestions a person accepts or rejects) and CRM checks in the nightly reconciliation (unit
status against holds and bookings, stuck imports). Prompt 4 builds rule 3 (the notification
hub) and moves account emails and site visit reminders onto it.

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

## Voice & AI data processors

| Provider                 | What it processes                                         | Where                         | Data-use & retention terms                                                                        |
| ------------------------ | --------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------- |
| **Plivo**                | PSTN/SIP call audio & Koyal TTS text                      | India (`India South` SIP)     | Telecom & TTS processor; check DPDP processor list (`docs/adr/0069-plivo-koyal-voices.md`)        |
| **LiveKit**              | Real-time call audio rooms (metadata holds only `callId`) | LiveKit Cloud (`India South`) | Ephemeral media routing in India; room recordings stored encrypted in our S3                      |
| **Sarvam AI**            | Call audio (STT) & advisor reply text (TTS)               | India                         | Paid API tier does not train on customer data; verify retention window before launch              |
| **Google Gemini**        | Masked conversation text (Aadhaar/cards/PINs stripped)    | Google Cloud API              | Paid API tier does not train on customer data; zero-retention/abuse-log check in launch checklist |
| **Anthropic** (optional) | Masked conversation text when `ANTHROPIC_API_KEY` is set  | Anthropic API                 | Commercial/paid API tier does not train on customer data; verify zero-retention agreement         |

## Planned modules (Prompts 2 to 14)

This is the expected order; each prompt may refine it.

| Prompt | Module                                    | Main contents                                                                                                      |
| ------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1      | **Foundation** (done)                     | monorepo, RLS isolation, outbox + worker, i18n, API/web base, CI                                                   |
| 2      | **Sign-in, teams and permissions** (done) | Google sign-in (ADR 0063), two-step login, sessions, invitations, roles and permissions, company admin, staff area |
| 3      | **CRM** (done)                            | contacts, consent and canContact, enquiries, deals, projects/units/prices, holds, bookings, partners, imports      |
| 4      | **Notification hub** (done)               | one place for WhatsApp/SMS/email/in-app; templates per language, consent/DND, quiet hours, delivery status         |
| 5      | **AI property advisor** (done)            | WhatsApp and web chat advisor, tools, grounding check, knowledge base, handover, widget, costs, evaluations        |
| 6      | **Voice AI agent** (done)                 | Python LiveKit agent in Indian languages, call records and transcripts, hand-off to people                         |
| 7      | **Campaigns and journeys** (done)         | approved bulk WhatsApp/SMS/email/AI-call campaigns, follow-up journeys, safety switches, attribution               |
| 8      | **Document Intelligence** (done)          | upload, scan, OCR, masking, extraction with quotes, review, deadlines, checklists, brokerage, Ask                  |
| 9      | **Billing** (done)                        | plans and trial, entitlements, usage, wallet, GST invoices, Razorpay payment links, dunning                        |
| 10     | **Support and dashboards** (done)         | help centre, diagnostic assistant, tickets, alerts, buyer service desk, 7 dashboards                               |
| 11     | **Hardening & i18n** (done)               | ASVS L2 security, KMS, DPDP/CERT-In privacy, backups/restore, OTel/Prometheus, 11-lang UI, Dockerfiles             |
| 12     | Channel partner and developer portals     | fuller partner portal, lead sharing between companies with explicit consent, developer inventory feeds             |
| 13     | Reports and analytics                     | dashboards, funnel and agent performance, exports, more reconciliation checks                                      |
| 14     | Production readiness                      | AWS Mumbai deployment, backups, monitoring, security review, data-protection (DPDP Act) compliance                 |
