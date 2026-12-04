import pg from "pg";
import { testDatabaseUrls } from "../src/testing.ts";

/** A raw connection as the app role, for SQL the Prisma API cannot express. */
export async function appRoleClient(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: testDatabaseUrls().app });
  await client.connect();
  return client;
}

/** A raw connection as the owner role, for inspecting the catalog. */
export async function ownerRoleClient(): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: testDatabaseUrls().owner });
  await client.connect();
  return client;
}
