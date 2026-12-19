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
- [x] **Prompt 3: CRM** (branch `phase-3-crm`)
  - Attempt limits (rate limits, login locks) moved to Postgres, shared by several app copies
  - Record visibility enforced by the database: agents see their own records, channel partners
    their firm's, managers the whole company or only their teams (teams and per-member scope)
  - Properties: projects (RERA, location, possession date, amenities, descriptions per
    language, media), towers, units with colour-coded grid, versioned price lists with price
    calculation and audited overrides, payment plans that must total 100%, CSV unit upload;
    resale and rental listings
  - Contacts with several phones and emails, one phone per company (duplicate warning), merge
    with full trace, Aadhaar numbers blocked in free text
  - Consent history per channel and purpose, do-not-contact list, company contact rules, and the
    single `canContact()` check (with a "not configured" DND registry)
  - Enquiries with versioned requirements (nothing silently overwritten; suggestions for a
    person to decide) and matching units and listings
  - Deals with configurable pipeline, board and list views, saved views, bulk actions; site
    visits with staff reminders; activity timeline; tasks; round-robin assignment rules
  - Holds that expire automatically, bookings with frozen cost sheet and payment schedule,
    double booking impossible (tested with 20 parallel attempts), cancellations
  - Channel partner firms, lead registration with protection window, append-only attribution
    evidence, partner portal
  - Website lead capture (site keys per domain, rate limit, honeypot, translated HTML snippet)
  - CSV import of contacts, enquiries and units (preview, mapping, dry run, background run with
    progress, error report), audited export with masked phones, search across records
  - Home page counts and a working "Add a project" checklist item; all screens in English and
    Hindi; fake CRM demo data in the seed; external CRM sync interface
  - Events for every CRM change (docs/events.md); CRM checks in the nightly reconciliation
- [x] **Prompt 4: Notification hub** (branch `phase-4-notifications`)
  - One hub (`sendNotification()`) for every message: idempotency, dedupe, language fallback
    with the reason recorded, canContact per channel at queue time and again before sending,
    quiet hours and avoid days reschedule, weekly limits, full status history
  - Each company's own providers (Meta WhatsApp Cloud API, Plivo SMS with DLT checks, SMTP
    email; SES prepared), secrets encrypted with per-company data keys, key rotation command;
    a FAKE twin for each, refused in production
  - Worker delivery with retries, fallback to the next channel, rate limits and a circuit
    breaker; signed webhooks stored once and processed idempotently; email bounce suppression
  - Template library with WhatsApp approval flow, SMS DLT matching, email; 17 starter templates
    in English and Hindi, preview and test send
  - Shared inbox: incoming WhatsApp and SMS linked to the contact (new numbers become leads),
    24-hour window, assignment, notes, STOP/START keywords applied at once
  - Bell with live updates (server-sent events), notification page and per-kind preferences
    with a daily summary email
  - Account emails, staff site visit reminders and new-lead alerts moved onto the hub; customer
    site visit confirmation and reminders (1 day and 2 hours before)
  - Message simulator for local use, unsubscribe page, messaging settings (retention, fallback)
  - "Connect WhatsApp" checklist item works; owner guides in docs/setup
- [x] **Prompt 5: AI property advisor** (branch `phase-5-advisor`)
  - `packages/agent`: one brain for WhatsApp, web chat and (next) voice; plain loop with at most
    6 tool rounds; Anthropic model adapter and FAKE models; versioned prompts in
    `prompts/advisor/v1`
  - 17 tools (property search, project details, price quotes, requirements without overwriting,
    enquiries, visit slots and booking, brochures, consent, handover, phone verification by
    code, own booking and next payment, knowledge search) through one gateway, also served to
    the voice agent with a service token and a per-call token
  - The AI's own database scope (current contact plus public company data), grounding check of
    every number, forbidden-content check, masking of Aadhaar, cards, passwords and codes,
    prompt-injection in documents withheld and logged
  - Knowledge base: FAQs, PDF/DOCX/TXT files with pages, project knowledge kept fresh by events,
    multilingual embeddings (Voyage) with hybrid search
  - Handover with routing and a summary, give back to AI, reply modes (AI replies, AI drafts,
    off), WhatsApp 24-hour rule, monthly budget with 80% and 100% alerts, per-turn cost log
  - Web chat widget (one script, Shadow DOM, about 7 KB gzipped): consent, streaming, uploads,
    language picker, offline form, continue on WhatsApp
  - Screens in English and Hindi: dashboard, conversations, knowledge base, playground, settings
    with widget preview and visit slots, inbox drafts and correction notes; "Set up the AI
    advisor" checklist item
  - 83 scripted evaluation conversations (20 attacks) in six language styles, run in CI with the
    FAKE model; `pnpm eval:advisor` for the real model
- [x] **Prompt 6: Voice AI agent** (branch `phase-6-voice`)
  - Python LiveKit agent (`apps/voice-agent`, uv, ruff, pyright, pytest, CI job): Sarvam speech
    in 11 languages, natural turn-taking, interruptions, fillers, silence and call length, keypad
    0, warm transfer, live redaction of spoken Aadhaar and card numbers, pronunciation list,
    apology on speech failure; fake speech and model for tests (86 tests in LiveKit text mode)
  - Voice gateway in the API: every rule shared with chat (tools, grounding per sentence before
    speech, masking, don't-call, recording objection, handover); room metadata holds only the
    call id
  - Phone numbers with series rules (140 promotional; 1601/1600 or ordinary for service) and
    the A2P declaration (TRAI 2026), voice settings, calls with transcripts, tools, speed and
    cost, recordings encrypted with retention, signed LiveKit and Plivo webhooks
  - Worker: dialling through canContact, after-call summary and CRM update, stale-call sweep,
    recording retention, reconciliation checks
  - Screens in English and Hindi: calls, call detail, Talk to the advisor (type or microphone),
    voice settings with samples, phone numbers, voice health, Call with AI on the contact page,
    "Set up the voice advisor" checklist item
  - 21 scripted calls in `evals/voice` over the real gateway (fake model in CI, `pnpm eval:voice`
    for the real model), a browser test, setup guides and India calling rules with sources
- [x] **Prompt 7: Campaigns and journeys** (branch `phase-7-campaigns`)
  - Audiences: live filters or CSV lists (quick match to existing contacts, or the Prompt 3
    importer with consent evidence), always with the builder's record visibility; "who can be
    reached" check with the same rules as a real send
  - Campaigns on WhatsApp, SMS, email and AI calls: A/B variants, template values, schedule,
    days, speed, budget; approval by a second person for every campaign (snapshot checked at
    launch); test send to yourself; pause, resume, stop, change speed
  - Calling window (09:00 to 21:00 India time at most) for every campaign channel, checked three
    times; AI call campaigns are voice-only with concurrency, per-minute and daily caps, retries
    after 4 hours, voicemail retried, wrong number and "don't call" handled
  - Safety switches: company "stop all outbound", platform emergency stop (staff only),
    auto-pause on opt-outs, failures, complaints, WhatsApp quality and budget
  - Journeys with versions (people stay on theirs; admins can move them), 9 triggers, exit
    rules, waits, templates, AI calls, conditions, tasks, tags, alerts; the people inside each
    journey, with "take out" by hand; six starters in English and Hindi installed OFF
  - Results: by status, channel, variant and language; delivery; why not reached; calls; cost
    split (messages, telephony, speech, model) against budget; last-touch attribution of
    replies, site visits and bookings; CSV export with masked phones (audited); payments
    recorded against bookings
  - Simulated AI calls for development and browser tests (`VOICE_SIMULATED_CALLS`, never in
    production): the message simulator ends a call as answered, no answer, busy or voicemail
  - Screens in English and Hindi; database, API and worker tests (a 10,000-contact campaign
    with two worker copies finishes in about 2 minutes locally, no duplicates); three browser
    flows; demo audiences, a finished campaign and starters
  - Speed rules (owner, deadline): faster CI, `@smoke` browser set, slow tests behind
    `RUN_SLOW_TESTS`; trimmed scope listed in `docs/later.md`
- [x] **Prompt 8: Document Intelligence** (branch `phase-8-documents`)
  - Arrival: upload (drag and drop, several files, 50 MB), WhatsApp "save to documents", email
    (adapter interface and a development simulator; unknown senders held); duplicates linked,
    not read twice
  - Pipeline, fail closed: ClamAV virus scan first, encryption with the company key, password
    PDFs (asked once, never stored), blurry or dark copies, Aadhaar masking (Verhoeff check,
    keywords, QR; first 8 digits hidden; unmasked original deleted), reading (text layer, Sarvam
    Document AI or fake), 23 document types, combined scans split, linking within the uploader's
    record scope, extraction where every value needs an exact quote from its page
  - Review: accept, correct (must be on the page or explained) or reject; nothing becomes a
    deadline before a person confirms it (database check)
  - Deadlines, the one home for due dates: instalments, registration (4 months), possession with
    grace, loan expiry, rent dates, demand letters, TDS deposit and certificate (rule by payment
    date), RERA s.13 and missing-OC checks; versioned legal rules pending a lawyer's review; team
    reminders and escalation; buyer payment reminders only through the Prompt 7 journey, keyed by
    deadline (each reminder once)
  - Checklists worked out from the documents, consistency checks for a person (nothing
    overwritten), brokerage from confirmed partner terms or by hand (GST and TDS as estimates),
    signed evidence packs with a verify check, retention of identity documents
  - Ask: answers only from visible documents with exact quotes and pages (grounding check);
    advisor tools for a verified buyer (`get_my_document_answer`, next payment from deadlines)
  - Screens in English and Hindi: documents and inboxes, review, deadlines, deal documents,
    settings with legal rules; "Upload documents" checklist item; demo seed; three browser flows
- [x] **Prompt 9: Billing** (branch `phase-9-billing`)
  - Versioned plans (Starter, Growth), a trial with ₹500 credit, plan changes at the next invoice
  - Entitlements, the one gate for paid actions; service messages never blocked for late payment
  - Usage meters with 80% and 100% alerts; the Usage page
  - Wallet: immutable ledger, debit at queue time with refund, zero floor for marketing, grace
    credit for service messages; top-ups by payment link
  - GST invoices (CGST/SGST or IGST, place of supply, amount in words), gap-free numbers per
    financial year, encrypted PDFs, credit notes; GST research for the accountant
  - Razorpay payment links and a FAKE twin; verified, stored-once webhooks
  - Dunning: reminders, past due, restricted, restored when paid
  - Staff billing page (credits, payments, credit notes, suspension, plan versions, settings)
  - Screens in English and Hindi; "Choose a plan" checklist item; demo seed
- [x] **Prompt 10: Support and dashboards** (branch `phase-10-support`)
  - Help centre with 12 starter articles in English and Hindi, searched by keywords and
    embeddings; staff editor
  - Help assistant ("?" button) with read-only diagnostic tools, grounding, platform-paid turns
  - Tickets: form, assistant and email (simulator); clocks and escalation; staff queues, canned
    replies, merge, internal notes, presence, call me back; access requests granted by the company;
    scanned attachments
  - Proactive alerts (12 kinds), de-duplicated, closing by themselves; staff email on wide problems
  - Service desk for buyers: requests, snag lists with PDF, complaints, buyer updates through the
    hub, satisfaction, refund facts only; advisor tools for buyers
  - Seven dashboards from nightly numbers plus live today, in record scope; audited CSV; Monday
    summary email
  - Incident banner; screens in English and Hindi; demo seed; safety tests
- [x] **Prompt 11: Hardening, privacy, backups, monitoring, performance & translations** (branch `phase-11-hardening`)
  - Security: API permission sweep, ASVS L2 checklist (`docs/security/asvs.md`), strict CSP (external theme script), SSRF-safe fetch, AWS KMS `ap-south-1` adapter, key rotation runbook, security attack integration suite, CI dependency/Semgrep/Trivy scans
  - Privacy & India compliance: encrypted ZIP company export, 30-day cancellable deletion with certificate, buyer data-principal find/export/correct/erase with legal-retention blocks, DPDP & CERT-In rules (`180` days logs, incident response runbook, data residency doc)
  - Backups & monitoring: `pnpm backup:db` & `pnpm restore:check` drill, W3C `traceparent`/OTel spans, Prometheus `/platform/metrics`, `/platform/system-health`, PII-scrubbed Sentry adapter, alert thresholds & runbook
  - Performance & Docker: 100k contacts / 1M messages DB benchmark + performance indexes, `k6` load scripts, multi-stage Dockerfiles for api/worker/web/voice-agent, production refusal of fake adapters
  - Translations & accessibility: `scripts/translate-all.ts`, 11-language locale sync, Noto fonts, staff Translation Review page (`/platform/translations`), 11-language glyph & `axe-core` accessibility Playwright tests
- [x] **UI Refresh** (branch `phase-ui-refresh`)
  - Design token pipeline: `brand/tokens.json` -> `packages/ui/src/tokens.css` (`pnpm brand:build` / `pnpm brand:check` in CI) + Tailwind v4 `@theme` mapping + `eigen/no-arbitrary-tailwind-values` ESLint rule
  - Shared `@eigen/ui` component library (`Button`, `Input`, `MoneyInput`, `PhoneInput`, `DatePicker`, `Combobox`, `Select`, `Checkbox`, `Radio`, `Switch`, `Badge`, `Card`, `StatCard`, `DataTable`, `Tabs`, `SegmentedControl`, `Dialog`, `Drawer`, `Popover`, `DropdownMenu`, `Tooltip`, `ToastProvider`, `Banner`, `EmptyState`, `Skeleton`, `Avatar`, `Breadcrumbs`, `Pagination`, `Stepper`, `Timeline`, `KanbanBoard`, `ChatThread`, `ChatBubble`, `FileDropzone`, `PageHeader`, `FilterBar`, `CommandPalette`, `Charts`, `LanguageSwitcher`, `ThemeSwitcher`, `LegalNotice`) + `/dev/ui` dev-only showcase
  - Self-hosted fonts (`Outfit`, `Inter`, `JetBrains Mono`, `Noto Sans Devanagari`), `ThemeSwitcher` (System / Light / Dark, light default, no flash), official logos/favicons/OG images from `brand/logos/`
  - Refreshed App Shell (collapsible 240px/64px sidebar, `brand-marigold` active marker, `⌘K` CommandPalette, mobile bottom nav, split `AuthLayout`), all `apps/web` screens, `apps/site` marketing website, Shadow DOM chat widget, email templates, and invoice PDFs
  - 34-screenshot Playwright gallery (`docs/ui-screenshots/index.html`) + `axe-core` WCAG 2.0 A/AA checks (0 serious/critical issues in light & dark)
- [x] **Prompt 11B: Public marketing website** (branch `phase-11b-website`)
  - Astro static site (`apps/site`) sharing Tailwind design tokens with `apps/web`, subsetted Inter & Noto Sans Devanagari fonts, root browser-language redirect, EN & HI routes (`/en/...`, `/hi/...`), and 9 regional languages marked "coming soon"
  - All marketing pages (Home, Channel Partners, Developers, Features with real demo screenshots from `apps/web`, Pricing from plan catalogue, Book a Demo form with consent + honeypot + rate limit, embedded AI chat widget with product FAQs, Security & Privacy, DRAFT Legal pages, Contact, About, 404)
  - Platform "Eigen Estate" organization + `sk_eigen_estate_site_localhost` seeded in `packages/db` and `packages/agent`
  - SEO (`sitemap.xml`, `robots.txt`, `hreflang`, canonical URLs, generated OG/Twitter PNGs, `schema.org` Organization/SoftwareApplication/FAQPage), Playwright E2E + axe + link checker, `infra/terraform/site.tf`, and honesty rules in `CLAUDE.md`
- [x] **Prompt 12: Voice AI quality** (branch `phase-12-voice-quality`)
  - Pre-call briefing & cross-channel rolling `relationship_summary` on `Contact`, `doNotAskAgain` tracking, speculative pre-fetch, returning-caller personalized greetings
  - Versioned call playbooks (8 goals, 8 tracked stages) & 11-language objection library (`en`/`hi` complete, 9 drafted for native review)
  - Speech naturalness (`prepareSpeakableSentence`, Sarvam speed/warmth/VAD/noise tuning), smart barge-in (ignores backchannels like `haan`/`ji`/`ok`), 67-scenario voice eval suite
  - Post-call quality scoring (0–100 across 7 dimensions), coaching flags, p50/p95 latency tracking, and Voice Settings / Call Detail UI updates
- [x] **Landing page build** (branch `phase-landing`)
  - Home page rebuilt from the approved design (`brand/landing/landing-design.dc.html`): header and 12 sections, typed content (`home.en.ts`), every size and colour a design token, rotating language name (stops for reduced motion), native FAQ, voice sample buttons (`pnpm site:voices`), English only
  - Google's own font files self-hosted, Indian scripts cut to the characters used; new social preview images
  - Inner pages restyled to match; Playwright tests for the rotation, reduced motion, keyboard FAQ, demo button, voice buttons, links and axe; Lighthouse mobile 98/100/96/100 on the home page; screenshots in `docs/ui-screenshots/landing/`
- [x] **QA, repair & polish** (branch `phase-fix-qa`)
  - Owner notes 1–12: Home dashboard StatCards, proportional marigold/neutral stage bars, consistent site-visit seed counts, Needs your attention / Recent activity / Quick actions, compact checklist; Lucide Bell & HelpCircle top bar icons with brand unread badge; Log out moved into UserMenu; CompanySwitcher dropdown; grouped collapsible Sidebar with Developer tools (`devOnly`) and Import/Export under Contacts; mobile slide-in + bottom nav; English-only `apps/site` (`/` serves English home, `/hi/*` redirects to English, no switcher/hreflang)
  - Flexible AI model provider (`ADVISOR_MODEL_PROVIDER=auto|anthropic|gemini|fake` with `GEMINI_API_KEY` support across `@eigen/agent`, `@eigen/documents`, `@eigen/shared`, and `apps/voice-agent`)
  - Fixed bookings & service settings 500s, document download 401, partner-portal/support-view 403s, `[object Object]` instalment title, phone touch targets, accessibility, and overflow
  - Automated Playwright app audit (`pnpm audit:app` -> `docs/qa/audit-report.md`, `docs/qa/index.html`) and 12 functional journeys (`pnpm test:journeys` -> `docs/qa/feature-checklist.md`), wired into CI (nightly & `main`); CI fails the audit on any problem (`AUDIT_FAIL_ON_PROBLEMS=1`)
  - Second repair pass: audit 107 → 0 problems: tables and the deals board no longer push the page sideways, shared `@eigen/ui` styles are generated (Tailwind `@source`), phone-size tabs, page buttons, pagination and switches, Search waits for 2 characters, Copy code confirms, widget preview without a sandbox warning, template slots shown as tags; demo data adds a web chat and a draft campaign; billing journey pays a test top-up
  - Help: an article for every main screen (EN/HI), Help panel full height; advisor default Gemini model `gemini-3.5-flash-lite` with thought signatures; microphone calls fixed (Sarvam `saaras:v4`, cleaned key terms, pause fallback)
  - Advisor prompt v2 (ADR 0065): natural style (react before asking, contractions, Hinglish, robotic vs natural examples), fuller tones, no unfilled placeholders, warmer English/Hindi call phrases and ten fillers each, readable office hours on calls; v1 safety rules unchanged; new `style` evals
  - Calls speak with Sarvam Bulbul v4 Flash (ADR 0066): conversational and customer voices for en, hi, mr, gu, kn, te, bn (ta, ml, pa, or stay on v3); the voice name decides the model; old default voices move to the new ones; per-language voice lists in Voice settings; speed is sent as pace; language switches change model and voice together
  - Calls flow like speech (ADR 0066 addendum): one Sarvam stream per reply instead of a new session per sentence (first line still flushed at once, a flush only when the next sentence is slow); waiting lines after 1.2 s, at most once per turn and never two turns in a row
  - Calls answer sooner and wait better: the turn-end model loads when the agent starts (it was silently falling back to pauses), words heard by speech-to-text count as speaking (no "are you still there?" while the caller answers), and a short "let me check" line comes right after a lookup when nothing has been said yet
  - Calls that talk instead of read (ADR 0068): prompt v3 (spoken Hinglish in Devanagari, no bookish Hindi, prices rounded to the nearest lakh with the cost-sheet note once per call, no codes read aloud, help the caller decide); rounded spoken prices pass the check; the script of a reply picks its voice; Roopa for both English and Hindi; one-question opening for returning callers; no sentence said twice
  - `pnpm dev` also starts the voice agent (`scripts/dev.mjs`) when uv and LiveKit are set up, so calls never connect to silence because it was not running; otherwise one line says why
  - Plivo Koyal voices (ADR 0069): `koyal_*` voices in Voice settings and Play sample; our own LiveKit engine on Koyal's Realtime WebSocket (pooled, cancel on interruption); a router speaks each reply with Koyal or Sarvam by the voice for that language; Sarvam stays for speech recognition and the defaults
  - Call with AI explains itself: the check above the button now includes "a call is still going on" and "called a few minutes ago" (with the time the next call is allowed), the button gives those exact reasons instead of a generic conflict, re-checks every 30 s, and a call that failed on our side before the person answered no longer blocks a retry
  - Call with AI also checks the plan and balance first (`checkEntitlement`, read-only): the box shows e.g. "AI calls are not part of the company's plan" instead of "Allowed now", and the button returns CALL_NOT_IN_PLAN
  - Upgrade now, pay the rest (ADR 0067): moving up to a dearer plan (same interval, active account) starts today with one invoice for the price difference for the days left, GST included and due today; AI calls work at once; downgrades still wait for the next invoice
  - A call nobody answers ends as "no answer" after 2 minutes (`voice_unanswered_calls`, worker tick), even when the phone network or the local simulated network never reports it; before, it showed "still going on" for 70 minutes
  - On the real phone network (LiveKit with a SIP trunk) a test (FAKE) number is never used as caller ID: Call with AI picks a real number or says "no calling number", and the worker refuses to dial one, instead of a call Plivo drops unheard while the app shows "ringing"
  - Call with AI checks that the voice advisor is on (Settings → AI advisor → Voice calls) before the button and again before the worker dials (VOICE_ADVISOR_OFF / NOT_DIALLED:VOICE_OFF): before, the person's phone rang and the AI hung up as soon as they answered
  - Outgoing calls ring for 45 seconds instead of 30 (the clock starts before the phone rings: people answered just as we cancelled), and the voice agent stops waiting as soon as the phone side has left the room
- [x] **Voice Tuning Lab** (branch `phase-voice-tuning`)
  - Caller-side audio latency harness (`caller_bot.py`), 8 kHz phone-line simulator (`phone_sim.py`), 155-utterance 7-language corpus (`corpus.py` + `consented-real/`), and `p50/p90/p95` per-stage + per-locale/provider Voice Health metrics
  - Speed tuning: `thinkingBudget: 0` + persistent `httpx.AsyncClient` on Gemini (`p50 1,032 ms → 738 ms`, `p95 1,436 ms → 871 ms`), `min_delay=0.35 s` endpointing, `mode="adaptive"` + `resume_false_interruption=True`, `preemptive_generation=True`, clause-level first-phrase streaming, fixed-phrase WAV cache, and `550 ms` tool acknowledgements
  - Blind listening lab (`/platform/voice-lab`), live TTS→STT pronunciation round-trip check (`5/5` passed), 14-case Indian call robustness tests, audio eval runner (`pnpm eval:voice-real`), human call review tags, versioned `VoiceProfile` rollback, A/B testing, live monitoring alerts, and cost-per-minute tracking
  - Fix (8 Dec): every Gemini voice turn was refused (`thinkingBudget: 0` on Gemini 3); thinking setting per model family, backup model on any non-key error, `VOICE_GEMINI_MODEL` (default `gemini-2.5-flash-lite`, first word ~0.5–0.7 s)
  - Prompt v4 (ADR 0070): openings no longer announce the AI (still truthful whenever asked); outgoing lead calls open from what the CRM really knows (name, project or BHK/area, portal) and learn missing details naturally, with no script
  - Lead calls follow the owner's reference call: two-step opening ("am I speaking with Manan?", then the fixed lead line), confirm known details instead of re-asking, note changes with `update_requirements`, steer to a site visit (WhatsApp requests: team sends after the call, then one gentle return to the visit); backchannels ("जी", "hmm") no longer stop the agent
  - The voice decides who speaks: a male voice uses the male Hindi forms ("बोल रहा हूँ") in every call line, filler and model reply, and a male voice still carrying the built-in name "Asha" introduces itself with its own name ("Rahul")
  - Sounds spoken, not read (research in `docs/voice/research.md`): whole sentences to the speech engine (no comma split), a spoken-style section in the prompt, Sarvam's Hinglish voices offered for Hindi calls
- [x] **Google sign-in only** (branch `phase-google-signin`, ADR 0063)
  - OpenID Connect with PKCE, state and nonce; ID token checked against Google's keys; accounts linked by Google id; FAKE Google page for local work and tests; production refuses the FAKE
  - Passwords, reset links, email confirmation and "change password" removed; two-step login kept; ownership transfer needs a fresh Google sign-in or a two-step code
- [x] **App screens in English only** (ADR 0064): no language menus; customers keep their 11 languages
- [ ] **Call tracking and the short phone prompt v25** (branch `phase-14-voice-listening`, ADR 0096): built and tested; waits for a new measurement, the replay test and the owner
- [ ] **Prompt 13: Full test, staging in AWS Mumbai & go-live readiness** (branch `phase-13-launch`)
- [ ] Prompt 10: Site visits, follow-ups and tasks
- [ ] Prompt 11: Deals, bookings and commissions
- [ ] Prompt 12: Channel partner and developer portals
- [ ] Prompt 13: Reports and analytics
- [ ] Prompt 14: Production readiness (AWS Mumbai)

The names of Prompts 2 to 14 are the current plan (see docs/architecture.md) and may change.
