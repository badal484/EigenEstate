# Eigen Estate

Eigen Estate is software for Indian real estate businesses. It has three parts:

- **AI property advisor**: talks to home buyers by voice call, WhatsApp and web chat, in Indian
  languages, and recommends suitable properties.
- **CRM**: leads, follow-ups, site visits, deals and channel-partner commissions.
- **Document Intelligence**: reads property documents (agreements, RERA papers) and answers
  questions about them.

It is sold to companies: first brokerages and channel partners, later developers. Each customer
company (an "organization") only ever sees its own data. The database enforces this, so a bug in
our code cannot leak it.

> **Status:** foundation, sign-in and teams, CRM, notification hub, AI advisor (chat and voice),
> campaigns and journeys, Document Intelligence, billing, support, and security/privacy/i18n
> hardening (Prompts 1 to 11). See [PROGRESS.md](PROGRESS.md).

---

## Run it on your computer (step by step)

You type the commands below into a **terminal** (on a Mac: the "Terminal" app).

### 1. Install the tools (one time)

| Tool                                                  | Why                                              | How to check                   |
| ----------------------------------------------------- | ------------------------------------------------ | ------------------------------ |
| [Git](https://git-scm.com/downloads)                  | downloads the code                               | `git --version`                |
| [Node.js 22](https://nodejs.org/) (LTS)               | runs the apps                                    | `node --version` shows `v22.x` |
| pnpm                                                  | installs packages                                | `pnpm --version`               |
| [Docker Desktop](https://docs.docker.com/get-docker/) | runs the database, file storage and test mailbox | `docker --version`             |

- **Node.js 22**: if you use [nvm](https://github.com/nvm-sh/nvm), run `nvm install` inside the
  project folder (it reads the `.nvmrc` file).
- **pnpm**: after Node is installed, run `corepack enable`. The right pnpm version is picked
  automatically from `package.json`.
- **Docker Desktop**: install it, open it once and wait until it says it is running.

### 2. Get the code and your settings file

Keep the project **outside iCloud Drive** (not on the Desktop or in Documents when "Desktop and
Documents" sync is on): iCloud can move files away while you work. We use
`~/Developer/EigenEstate`.

```bash
mkdir -p ~/Developer && cd ~/Developer
git clone https://github.com/badal484/EigenEstate.git
cd EigenEstate
cp .env.example .env
```

`.env` holds your local settings. The values in `.env.example` already work for local use.
**Never put real passwords or keys in `.env.example`**, and never commit `.env`.

### 3. Install packages

```bash
pnpm install
```

### 4. Start the local services (database, file storage, mailbox)

```bash
pnpm infra:up
```

This starts, in Docker:

- **Postgres 16 with pgvector** (the database) on port 55432, with the databases `eigen_dev` and
  `eigen_test`
- **MinIO** (stands in for Amazon S3 file storage) on port 9000, with the bucket `eigen-local`
- **Mailpit** (catches every email the app sends, so nothing reaches real people) on port 8025

The first run downloads the images and can take a few minutes. Stop everything later with
`pnpm infra:down` (your data is kept).

### 5. Prepare the database

```bash
pnpm db:migrate   # creates the tables and the company-isolation rules
pnpm db:seed      # adds two fake demo companies with fake CRM data (projects, units, buyers, deals)
```

Sign-in is with Google only (ADR 0063). Locally, `GOOGLE_SIGNIN_PROVIDER=fake` (the default)
shows a **Test Google sign-in** page instead of Google: type `owner@asha-realty.example.com` (or
`owner@bodhi-homes.example.com`) to log in as a demo owner. For real Google, see
[the launch checklist](docs/launch-checklist.md).

For a one-click demo, set `ENABLE_DEMO_LOGIN=true` in `.env`: the log-in page then shows **Try the
demo**, which opens Asha Realty (Demo) without Google. Local only; production refuses it.

To get one more demo company with the same sample data for your own Google account, run
`pnpm demo:company --email you@gmail.com --name "Your Name"` (local only; the email goes only into
your local database).

`pnpm db:reset` empties the local database and re-creates the tables (local `dev`/`test`
databases only; it refuses anything else).

### 6. Start the apps

```bash
pnpm dev
```

This starts the **API**, the **worker** (background jobs), the **web app** and, when it can, the
**voice agent** (it speaks on calls; its lines start with `[voice]`). The voice agent needs
[uv](https://docs.astral.sh/uv/) and `LIVEKIT_URL` in `.env`; otherwise one `[voice] not started`
line says why and the rest runs as usual (`VOICE_AGENT=0 pnpm dev` leaves it out on purpose).
Leave the terminal open; press `Ctrl+C` to stop.

### 7. Open it

| What                         | Address                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| Web app                      | http://localhost:5173                                                                            |
| API health check             | http://localhost:4000/api/v1/health                                                              |
| API readiness (DB + storage) | http://localhost:4000/api/v1/ready                                                               |
| API documentation            | http://localhost:4000/api/docs (development only)                                                |
| Test mailbox (Mailpit)       | http://localhost:8025                                                                            |
| File storage (MinIO)         | http://localhost:9001 (user and password: `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` in `.env`) |

The app's screens are in English only (ADR 0064). Use the moon/sun button for dark
mode.

### 8. Try it: create an account and a company

1. Open http://localhost:5173 and click **Create an account**. Accept the terms and click
   **Sign up with Google**.
2. On the **Test Google sign-in** page type any email (nothing leaves your computer) and a name.
3. The setup wizard asks for the company details, the languages your company works in, and
   (optionally) colleagues to invite.
4. The home page shows the getting-started checklist and **"API is running"**.
5. To try a team: on **Team**, invite another email address, open the invitation from Mailpit in a
   private browser window, sign up there with that email on the test Google page and accept.
6. Under **My account** you can change your language, see where you are logged in, and turn on
   two-step login with an authenticator app (Google Authenticator, Microsoft Authenticator...).

### 9. Try the CRM

Log in as a demo owner (see step 5) to start with fake data, or use your own new company.

1. **Projects**: open **Projects**, add a project, then on its page add towers and units one by
   one or click **Add many units from a CSV file** (columns such as Tower, Unit, Floor, Type,
   Carpet area, Facing). The unit grid is coloured by status. Add a **price list** and a
   **payment plan** (milestones must add up to exactly 100%).
2. **Contacts**: open **Contacts** and add a buyer. Typing a phone number that already exists
   shows the existing contact instead of creating a second one. The contact page shows exactly
   which channels may be used and why (the consent panel).
3. **Enquiries and matches**: on a contact, add an enquiry with a budget and BHK; the enquiry
   page lists matching units. Start a deal from a match.
4. **Deals**: **Deals** shows a board by stage and a list with filters, saved views and bulk
   actions. On a deal: schedule a site visit and mark it done, put the unit on hold, book it
   (the cost sheet is frozen), and cancel the booking if needed.
5. **Website form**: **CRM settings** > **Website forms** > add a form with your website's
   domain, then **Show HTML** to copy the form for your website.
6. **Channel partners**: add a partner firm (status Empanelled), invite someone as
   **Channel partner**, link them to the firm in **CRM settings** > **Teams**. They see only
   **My partner portal**, where they register customers.
7. **Import and export**: **Import and export** imports contacts or enquiries from CSV (preview,
   check, confirm) and downloads lists. Exports are recorded in the audit log.

Agents see only their own contacts, enquiries and deals; this is enforced by the database.

### 10. Try messaging (no real WhatsApp or SMS account needed)

The demo companies come with **simulated** WhatsApp, SMS and email channels and the starter
message templates. Nothing really leaves your computer.

1. Log in as a demo owner and open **Messaging → Message simulator**. (In your own new company,
   press **Connect simulated channels** first.)
2. Under **Send as a customer**, type a fictional number such as `+91 90000 12345` and a message.
   Open **Messaging → Inbox**: the conversation is there, a new contact and enquiry were
   created, and the bell (top right) shows an alert. Reply from the inbox.
3. Back in the simulator, **What the providers received** shows your reply. Press
   **Delivered** or **Read** and watch the status change in **Messaging → Message log**.
4. Send `STOP` as the customer: marketing consent is withdrawn at once and one confirmation is
   sent. Marketing messages to that contact are now blocked, with the reason shown in the log.
5. Schedule a site visit for a contact with WhatsApp permission: the confirmation is sent and
   reminders are scheduled. Move the **Company clock** forward a day to see the reminder go.
6. **Message templates** shows every text in English and Hindi with a live preview.
   **Channels** is where a company connects its real accounts; the step-by-step guides are in
   `docs/setup/` (whatsapp.md, sms-dlt.md, email.md).

Emails sent through the simulated email channel are written to `.data/messages/`.

### 11. Try the AI advisor (no AI account needed)

Without a model key the advisor runs on a **FAKE model**: simple rules that use the real tools,
knowledge base and checks, so you can try everything for free. Its replies are plain; the real
model writes natural replies.

1. Log in as the Asha Realty owner (AI replies on) or the Bodhi Homes owner (AI drafts: a person
   approves each reply). The seed added FAQs in English, Hindi and Marathi, project knowledge,
   visit slots and a website key.
2. **AI advisor → Playground**: chat as a customer. You see each tool call, its result, the
   grounding check and the cost. Nothing is saved or sent.
3. **Messaging → Message simulator**: send as a customer, for example
   `2 BHK chahiye 80 lakh tak` or `I want to visit on Saturday`. The AI reply arrives through the
   hub; **AI advisor** shows the conversation, the tools used and any handover. Send
   `I want to talk to a person` to see the handover alert in the bell.
4. **Settings → AI advisor**: name, tone, languages, working hours, reply mode per channel,
   monthly budget, visit slots and the website widget (look, allowed domains, snippet, preview).
5. **AI advisor → Knowledge base**: add FAQs, upload a PDF, DOCX or TXT, re-index and try a
   search.

**Using the real model.** Put your keys in `.env` (never commit them) and restart `pnpm dev`:

```
ANTHROPIC_API_KEY=your-key       # the advisor model (ADVISOR_MODEL, default claude-opus-5-5)
VOYAGE_API_KEY=your-key          # multilingual search; optional, see docs/adr/0024
```

Then `pnpm eval:advisor` scores the real model on the 83 scripted conversations and writes a
report to `evals/reports/`. It costs a little money per run and never runs in CI. Without a
key it only writes a "not run" note.

**Put the chat widget on a website.** In **Settings → AI advisor → Website widget**, add the
website's domain (for local tests `localhost` is already allowed) and copy the snippet: one
`<script>` tag, pasted before `</body>` on every page. To try it locally, save the snippet in a
file `test.html` in an empty folder, run this in that folder and open
http://localhost:8000/test.html:

```bash
python3 -m http.server 8000
```

The widget asks the visitor to accept the chat terms, then answers in their language. To see
their own booking or next payment, a visitor verifies their phone with a 6-digit code; in the
simulator, **What the providers received** shows the code.

### 12. Try the voice advisor (no phone or speech account needed)

The seed adds a **test** advisor number and a test callback number (they never dial), voice
settings with a pronunciation list and a transfer list, and two finished example calls.

1. Log in as the Asha Realty owner. **Voice advisor → Calls** lists the example calls; open one
   to see the transcript (each line with its fact check, tools and speed), the summary, the cost
   and any handover.
2. **Voice advisor → Talk to the advisor**: choose a contact (optional), keep **Type (text
   mode)** and press **Start the call**. Type what a caller would say, for example
   `Mujhe 80 lakh tak 2BHK chahiye`. You see each spoken sentence, fillers, tools, checks and
   cost. Test calls read real data but never send or save anything.
3. **Voice settings** (voices, opening line, recording, call limits, fillers, pronunciations,
   transfer list) and **Phone numbers** (series rules) are under **Voice advisor**. **Voice
   health** shows speed against the targets.
4. **Talk with a microphone** (optional): install the LiveKit server (`brew install livekit`) and
   [uv](https://docs.astral.sh/uv/) (Python), copy the `LIVEKIT_*` lines from `.env.example`
   into `.env`, run `pnpm voice:download-files` once, then start `pnpm voice:livekit` and, in a
   second terminal, `pnpm dev` (it starts the voice agent too). Choose **Microphone** on the
   Talk page.
   Add `SARVAM_API_KEY` to hear real Indian-language speech; without it you type your lines.

Real phone calls need Plivo, LiveKit in the India region, and the calling rules in
`docs/setup/calling-rules-india.md` (read it with your lawyer first). Guides: `docs/setup/livekit.md`,
`plivo.md`, `sarvam.md`. `pnpm eval:voice` scores the real model on 21 scripted calls (needs
`ANTHROPIC_API_KEY`; never in CI).

### 13. Try campaigns and follow-up journeys (no real accounts needed)

The seed adds two sample audiences, one finished demo campaign with results ("Site visit
reminders (demo)") and the six starter journeys, all switched **off**, for both demo companies.

1. Log in as the Asha Realty owner and open **Campaigns**. Open the demo campaign to see the
   results: delivery, why some contacts were not reached, cost split, attribution (the rule is
   on the page) and the CSV export with partly hidden phone numbers.
2. **Message simulator** (`/dev/simulator`) → **Connect simulated channels**. Then **Audiences
   → Who can be reached?** shows, per channel, who can be reached and why not, with 20 examples.
3. **New campaign**: pick an audience, WhatsApp, a template (for example `welcome`) and save.
   Ask for approval. A **second person** with approval rights (the demo manager cannot; the
   owner can) approves it, then **Launch**.
4. Campaigns only send inside the calling window (default Monday to Saturday, 10:00 to 19:00
   India time, never wider than 09:00 to 21:00). In the simulator, move the company clock to a
   weekday morning: the message appears under **What the providers received**; mark it
   delivered and watch the campaign page.
5. **AI call campaigns**: set `VOICE_SIMULATED_CALLS=true` in `.env` (development only) and
   restart `pnpm dev`. Add a service number under **Phone numbers** (tick "declared for AI
   calls"), record call permission on a contact, build a campaign with **AI call**, approve and
   launch. Placed calls appear under **Simulated calls** in the simulator: press **No answer**,
   **Answered** or **Answering machine** and watch the retry 4 hours later (move the clock).
6. **Journeys**: turn on **New lead follow-up**, send an enquiry from a website form
   (**CRM settings → Website forms**), move the clock 6 minutes and see the welcome go out. The
   journey page lists the people inside. Reply from the simulator as the customer and they
   leave at once.
7. **Outbound settings**: calling window, holidays, speed and call limits, retries, journey
   limits, auto-pause thresholds and the **Stop everything now** switch. Staff have a platform
   emergency stop under `/platform`.

### 14. Try documents and deadlines (no OCR account or scanner needed)

The seed books one deal per demo company and adds three SPECIMEN documents (an agreement for
sale, a demand letter and a channel partner agreement) read with the fake reader; the demand
letter's values are already confirmed. Locally the fake virus scanner and reader are used; the
synthetic test files are in `fixtures/documents/`.

1. Open **Documents**: the lists **To review**, **Unassigned** and **Needs attention**. Drag a
   file from `fixtures/documents/` onto the page; it is scanned, read and shown as **Ready** in
   a few seconds (the worker must be running).
2. Open the agreement: click a value to see its quote highlighted on the page, then **Accept**,
   **Correct** (the new value must be on the page, or add a note) or **Reject**. Keys J and K
   move between values.
3. Open **Deadlines**: instalments from the booking, the demand letter's due date and the
   possession and registration dates once the agreement's values are accepted. Close one with
   a note.
4. On the deal page: the checklist (with the "not a legal opinion" notice), checks for a person,
   brokerage with its calculation (GST and TDS as estimates), **Download evidence pack** and
   **Ask the documents** ("When is possession promised?").
5. **Document settings**: page allowance, how long documents are kept, which types buyers may
   ask the AI about, and the legal rules (each "pending" a lawyer's review).

For the real virus scanner run `docker compose up -d clamav` and set `DOCUMENT_SCANNER=clamav`.

### 15. Eigen Estate staff (platform admin)

Staff pages are at http://localhost:5173/platform. Nobody can become staff through the website;
create the first staff account in the terminal:

```bash
pnpm platform:create-admin
```

It asks for an email and name (or makes an existing account staff); staff then sign in with the
Google account of that email. At the first login
the staff member must set up two-step login. Staff see a list of companies with counts only; they
can read a company's data only while an owner or administrator of that company allows support
access (**Company settings → Security**), and every such view is written to that company's audit
log.

### 16. Try support, the service desk and dashboards

1. Click **?** at the top right: search the help centre, or ask the Help assistant "Why was my
   last WhatsApp not sent?". It reads (never changes) your company's data and can open a ticket.
2. **Support → Tickets**: raise a ticket; staff answer it on http://localhost:5173/platform/support.
   If staff need to see your data they ask, and an owner or admin grants or declines.
3. **Service desk**: buyers' after-sales requests (the seed adds a payment question, a snag list
   and a complaint). Update a request and the buyer gets a message through the hub (see Mailpit
   or the message log).
4. **Reports**: seven dashboards and CSV export. Numbers for past days are built nightly; to build
   them now run `pnpm db:seed` again.

The help articles are installed by `pnpm help:install` (part of `pnpm db:seed`).

---

## Everyday commands

| Command                           | What it does                                                                                                                                                                                                    |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                        | start API, worker, web app and the voice agent                                                                                                                                                                  |
| `pnpm lint`                       | check code style and rules                                                                                                                                                                                      |
| `pnpm typecheck`                  | check TypeScript types                                                                                                                                                                                          |
| `pnpm test`                       | fast tests (no database needed)                                                                                                                                                                                 |
| `pnpm test:integration`           | tests against the real test database (wipes `eigen_test`)                                                                                                                                                       |
| `pnpm test:e2e`                   | real-browser tests (Playwright); wipes `eigen_test`                                                                                                                                                             |
| `pnpm build`                      | production build of every app                                                                                                                                                                                   |
| `pnpm i18n:check`                 | check translation files; lists untranslated text                                                                                                                                                                |
| `pnpm eval:advisor`               | score the real AI model (needs `ANTHROPIC_API_KEY`)                                                                                                                                                             |
| `pnpm eval:voice`                 | score the real model on scripted calls (needs a key)                                                                                                                                                            |
| `pnpm test:voice`                 | Python voice agent checks and tests (needs uv)                                                                                                                                                                  |
| `pnpm voice:livekit`              | start a local LiveKit server (microphone calls)                                                                                                                                                                 |
| `pnpm voice:dev`                  | start only the Python voice agent                                                                                                                                                                               |
| `pnpm db:migrate`                 | apply database changes                                                                                                                                                                                          |
| `pnpm db:reset`                   | empty the local dev database and re-apply changes                                                                                                                                                               |
| `pnpm dev:delete-contact <phone>` | local testing: delete a contact and all its history, so one test number starts again as a new lead (refused in production); with `ENABLE_TEST_CONTACT_DELETE=true` owners also get a button on the contact page |
| `pnpm db:seed`                    | add the demo companies                                                                                                                                                                                          |
| `pnpm platform:create-admin`      | create an Eigen Estate staff account (terminal only)                                                                                                                                                            |
| `pnpm backup:db`                  | create a logical database backup in `.data/backups/`                                                                                                                                                            |
| `pnpm restore:check`              | restore the latest backup into a scratch DB and verify it                                                                                                                                                       |

A piece of work counts as done only when `lint`, `typecheck`, `test` and `test:integration` all pass.
While building, follow the speed rules in `CLAUDE.md`: `pnpm --filter @eigen/e2e exec playwright
test --grep @smoke` runs the browser smoke set, and slow tests (10,000 contacts, evaluations)
run only with `RUN_SLOW_TESTS=1` (CI sets it on main, nightly and by hand).

**End-to-end tests** start their own API (port 4100), worker and web app (port 5180) on the test
database, so they do not disturb `pnpm dev`. The first time, install the browser with
`pnpm --filter @eigen/e2e exec playwright install chromium`. They read emails from the folder
`.data/e2e-emails`, or from Mailpit if `E2E_MAILPIT_URL=http://localhost:8025` is set in `.env`.

## Using your own Postgres instead of Docker

If you already run Postgres 16 with the pgvector extension, point the URLs in `.env` at it (and
`ADMIN_DATABASE_URL` at a superuser login), then run `pnpm db:setup` once. It creates the two
database logins (`eigen_owner`, `eigen_app`), the databases and the extensions. Then continue with
`pnpm db:migrate`.

## Marketing website (`apps/site`)

The public marketing website (`apps/site`) is a static **English-only** Astro site (`/` serves the English home page directly; any `/hi/...` URL redirects to its English equivalent) with an embedded AI chat widget and demo request form:

- Run locally: `pnpm --filter @eigen/site dev` (opens on `http://localhost:4321`, proxying `/api` to `http://localhost:4000`)
- Build static output: `pnpm --filter @eigen/site build` (outputs to `apps/site/dist/`)
- Run unit tests: `pnpm --filter @eigen/site test`
- The home page text lives in `apps/site/src/content/home.en.ts` and inner pages in `apps/site/src/i18n/en.ts`; the approved design it copies is `brand/landing/landing-design.dc.html`.

## App audit & functional journeys (`e2e/audit`, `e2e/journeys`)

- **Full UI/permission/a11y audit**: `pnpm audit:app` resets and seeds the test database, starts API/worker/web, signs in as every role (`OWNER`, `ADMIN`, `MANAGER`, `AGENT`, `CHANNEL_PARTNER`, `VIEWER`, `PLATFORM`), visits every route across desktop/tablet/phone and light/dark themes, and writes `docs/qa/audit-report.md` and `docs/qa/index.html`.
- **Functional journeys**: `pnpm test:journeys` runs 12 end-to-end user journeys across all modules with fake providers and writes `docs/qa/feature-checklist.md`.
- Styles: edit `apps/site/src/styles/site.src.css` (exact sizes), then run
  `pnpm --filter @eigen/site styles:build`; it writes `site.css` with design tokens and adds any new
  size to `brand/tokens.json` with `--sync` (then run `pnpm brand:build`). The site's
  `typecheck` fails if `site.css` is out of date.
- Fonts are self-hosted: `pnpm --filter @eigen/site fonts` downloads them once and cuts the Indian
  scripts to the characters the home page uses (needs `pip install fonttools brotli`). Run it
  again after changing the language names on the home page.
- Voice samples: with `SARVAM_API_KEY` in `.env`, `pnpm site:voices` writes
  `apps/site/public/voices/*.ogg` (needs `ffmpeg`). Without them the buttons show "Sample coming
  soon".
- Social preview images: `node apps/site/scripts/generate-og.mjs` (uses Playwright from `e2e/`).

## Brand & design tokens (`brand/tokens.json` & `@eigen/ui`)

All colours, fonts, spacing, radii, shadows, and control sizes come from `brand/tokens.json`:

- Edit `brand/tokens.json`, then run `pnpm brand:build` to regenerate `packages/ui/src/tokens.css` (`pnpm brand:check` verifies it is up to date in CI).
- Shared accessible React primitives live in `packages/ui` (`@eigen/ui`); inspect every component in light/dark and EN/HI at `/dev/ui` in local development (`pnpm dev`).

## Troubleshooting

- **"Invalid configuration. Fix these environment variables"**: a value in `.env` is missing or
  wrong. The message names it. Compare with `.env.example`.
- **"port is already allocated"** when running `pnpm infra:up`: another program uses that port.
  Change the matching `*_HOST_PORT` value in `.env` (and the port in the URLs).
- **"Port 5173 is already in use"** when running `pnpm dev`: another app (for example another
  Vite project) uses it. Set `WEB_PORT=5174` in `.env` and open http://localhost:5174 instead.
- **Login works but you are logged out at once (Safari)**: Safari may refuse "secure" cookies on
  `http://localhost`. Set `COOKIE_SECURE=false` in `.env` (local only; production refuses it).
- **No email arrives**: emails are sent by the worker, which `pnpm dev` starts. Check Mailpit at
  http://localhost:8025. Without Docker, set `EMAIL_TRANSPORT=file` and read the files in
  `.data/emails`.
- **"Too many attempts"**: Google sign-in starts are limited per minute and IP
  (`AUTH_RATE_LIMIT_PER_MINUTE`).
- **The home page says "Cannot reach the API"**: check that `pnpm dev` is running and shows no
  errors.
- **Browser tests time out starting a server** (`pnpm test:e2e`): another program uses port 4100
  or 5180. Run `E2E_API_PORT=4110 E2E_WEB_PORT=5190 pnpm test:e2e`.
- **Messages stay "Scheduled"**: outside the company's allowed hours (quiet hours, India time)
  customer messages wait until morning. In the message simulator, move the company clock forward.

## Where things are

See [CLAUDE.md](CLAUDE.md) for the folder map and project rules, and
[docs/architecture.md](docs/architecture.md) for how the parts fit together. Everything the
owner must do by hand before launch (accounts, keys, lawyer and accountant checks) is in
[docs/launch-checklist.md](docs/launch-checklist.md).
