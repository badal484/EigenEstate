import PgBoss from "pg-boss";
import pg from "pg";

/**
 * Installs pg-boss's tables into the existing "pgboss" schema on first start.
 *
 * Why: pg-boss runs `CREATE SCHEMA IF NOT EXISTS`, which needs CREATE rights on
 * the whole database. The app role (eigen_app) deliberately does not have them.
 * The database setup (infra/postgres/init.sh or `pnpm db:setup`) creates the
 * "pgboss" schema owned by eigen_app, so here we run pg-boss's own install SQL
 * without that one statement. Later pg-boss upgrades migrate normally.
 */
export async function ensureJobSchema(
  connectionString: string,
  schema = "pgboss",
): Promise<boolean> {
  const client = new pg.Client({ connectionString, application_name: "eigen-worker-setup" });
  await client.connect();
  try {
    const exists = await client.query<{ name: string | null }>("SELECT to_regclass($1) AS name", [
      `${schema}.version`,
    ]);
    if (exists.rows[0]?.name) return false;
    const schemaExists = await client.query("SELECT 1 FROM pg_namespace WHERE nspname = $1", [
      schema,
    ]);
    if (!schemaExists.rowCount) {
      throw new Error(
        `Schema "${schema}" is missing. Run "pnpm db:setup" (or recreate the Docker database) to create it.`,
      );
    }
    const createStatement = new RegExp(`CREATE SCHEMA IF NOT EXISTS ${schema}\\b`);
    const plans = PgBoss.getConstructionPlans(schema);
    if (!createStatement.test(plans)) {
      throw new Error("pg-boss install SQL changed; review ensureJobSchema()");
    }
    await client.query(plans.replace(createStatement, "SELECT 1"));
    return true;
  } finally {
    await client.end();
  }
}
