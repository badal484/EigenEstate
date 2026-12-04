/**
 * One-time setup for a Postgres that is NOT the Docker one (Docker does this by itself
 * in infra/postgres/init.sh: keep the two in sync).
 *
 * Using ADMIN_DATABASE_URL (a superuser), it creates, if missing:
 *   - role eigen_owner (owns the databases, runs migrations)
 *   - role eigen_app   (used by the apps; NO BYPASSRLS, owns nothing)
 *   - the dev and test databases named in DATABASE_URL / TEST_DATABASE_URL
 *   - the pgvector extension in an "extensions" schema
 *   - a "pgboss" schema (job queue) owned by eigen_app
 * Passwords are taken from MIGRATION_DATABASE_URL and DATABASE_URL.
 * Safe to run again.
 */
import pg from "pg";
import { dbScriptsEnvSchema, parseEnv } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";

loadDotEnv();
const env = loadConfigOrExit(() => parseEnv(dbScriptsEnvSchema));
if (!env.ADMIN_DATABASE_URL) {
  console.error("ADMIN_DATABASE_URL is required for db:setup (a Postgres superuser login).");
  process.exit(1);
}

const app = new URL(env.DATABASE_URL);
const owner = new URL(env.MIGRATION_DATABASE_URL);
if (app.username !== "eigen_app" || owner.username !== "eigen_owner") {
  console.error("DATABASE_URL must log in as eigen_app and MIGRATION_DATABASE_URL as eigen_owner.");
  process.exit(1);
}
const databases = [env.DATABASE_URL, env.TEST_DATABASE_URL]
  .filter((u): u is string => !!u)
  .map((u) => new URL(u).pathname.slice(1));

const ident = (name: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsafe database name: ${name}`);
  return `"${name}"`;
};

async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

async function upsertRole(c: pg.Client, name: string, password: string, attrs: string) {
  const exists = await c.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [name]);
  const pw = (await c.query("SELECT quote_literal($1) AS q", [password])).rows[0].q as string;
  const verb = exists.rowCount ? "ALTER" : "CREATE";
  await c.query(`${verb} ROLE ${ident(name)} ${attrs} PASSWORD ${pw}`);
  console.log(`${verb === "CREATE" ? "created" : "updated"} role ${name}`);
}

await withClient(env.ADMIN_DATABASE_URL, async (c) => {
  await upsertRole(
    c,
    "eigen_owner",
    decodeURIComponent(owner.password),
    "LOGIN CREATEDB NOBYPASSRLS",
  );
  await upsertRole(
    c,
    "eigen_app",
    decodeURIComponent(app.password),
    "LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS",
  );
  for (const db of databases) {
    const exists = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [db]);
    if (!exists.rowCount) {
      await c.query(`CREATE DATABASE ${ident(db)} OWNER eigen_owner`);
      console.log(`created database ${db}`);
    }
  }
});

for (const db of databases) {
  const url = new URL(env.ADMIN_DATABASE_URL);
  url.pathname = `/${db}`;
  await withClient(url.toString(), async (c) => {
    await c.query(`REVOKE ALL ON DATABASE ${ident(db)} FROM PUBLIC`);
    await c.query(`GRANT CONNECT, TEMPORARY ON DATABASE ${ident(db)} TO eigen_app`);
    await c.query("CREATE SCHEMA IF NOT EXISTS extensions AUTHORIZATION eigen_owner");
    await c.query("CREATE EXTENSION IF NOT EXISTS vector SCHEMA extensions");
    await c.query("GRANT USAGE ON SCHEMA extensions TO eigen_app");
    // Job queue tables (pg-boss). Owned by the app role; holds no company data.
    await c.query("CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION eigen_app");
    console.log(`database ${db}: access, pgvector and job-queue schema ready`);
  });
}
console.log("Database setup done. Next: pnpm db:migrate");
