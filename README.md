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

> **Status:** foundation only (Prompt 1 of 14). See [PROGRESS.md](PROGRESS.md).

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

```bash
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
pnpm db:seed      # adds two fake demo companies, each with one owner
```

`pnpm db:reset` empties the local database and re-creates the tables (local `dev`/`test`
databases only; it refuses anything else).

### 6. Start the apps

```bash
pnpm dev
```

This starts three things together: the **API**, the **worker** (background jobs) and the **web
app**. Leave the terminal open; press `Ctrl+C` to stop.

### 7. Open it

| What                         | Address                                                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| Web app                      | http://localhost:5173                                                                            |
| API health check             | http://localhost:4000/api/v1/health                                                              |
| API readiness (DB + storage) | http://localhost:4000/api/v1/ready                                                               |
| API documentation            | http://localhost:4000/api/docs (development only)                                                |
| Test mailbox (Mailpit)       | http://localhost:8025                                                                            |
| File storage (MinIO)         | http://localhost:9001 (user and password: `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` in `.env`) |

The home page shows **"API is running"** when everything works. Use the language menu at the top
right to switch language, and the moon/sun button for dark mode.

---

## Everyday commands

| Command                 | What it does                                              |
| ----------------------- | --------------------------------------------------------- |
| `pnpm dev`              | start API, worker and web app                             |
| `pnpm lint`             | check code style and rules                                |
| `pnpm typecheck`        | check TypeScript types                                    |
| `pnpm test`             | fast tests (no database needed)                           |
| `pnpm test:integration` | tests against the real test database (wipes `eigen_test`) |
| `pnpm build`            | production build of every app                             |
| `pnpm i18n:check`       | check translation files; lists untranslated text          |
| `pnpm db:migrate`       | apply database changes                                    |
| `pnpm db:reset`         | empty the local dev database and re-apply changes         |
| `pnpm db:seed`          | add the demo companies                                    |

A piece of work counts as done only when `lint`, `typecheck`, `test` and `test:integration` all pass.

## Using your own Postgres instead of Docker

If you already run Postgres 16 with the pgvector extension, point the URLs in `.env` at it (and
`ADMIN_DATABASE_URL` at a superuser login), then run `pnpm db:setup` once. It creates the two
database logins (`eigen_owner`, `eigen_app`), the databases and the extensions. Then continue with
`pnpm db:migrate`.

## Troubleshooting

- **"Invalid configuration. Fix these environment variables"**: a value in `.env` is missing or
  wrong. The message names it. Compare with `.env.example`.
- **"port is already allocated"** when running `pnpm infra:up`: another program uses that port.
  Change the matching `*_HOST_PORT` value in `.env` (and the port in the URLs).
- **"Port 5173 is already in use"** when running `pnpm dev`: another app (for example another
  Vite project) uses it. Set `WEB_PORT=5174` in `.env` and open http://localhost:5174 instead.
- **The home page says "Cannot reach the API"**: check that `pnpm dev` is running and shows no
  errors.

## Where things are

See [CLAUDE.md](CLAUDE.md) for the folder map and project rules, and
[docs/architecture.md](docs/architecture.md) for how the parts fit together.
