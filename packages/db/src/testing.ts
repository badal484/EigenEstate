/**
 * Helpers for integration tests in any package (import from "@eigen/db/testing").
 * They use TEST_DATABASE_URL (app role) and TEST_MIGRATION_DATABASE_URL (owner role).
 */
import { randomUUID } from "node:crypto";
import { loadDotEnv } from "@eigen/shared/node";
import { createDb, type Db } from "./client.ts";
import { createOrganizationWithOwner } from "./organizations.ts";

export function testDatabaseUrls(): { app: string; owner: string } {
  loadDotEnv();
  const app = process.env.TEST_DATABASE_URL;
  const owner = process.env.TEST_MIGRATION_DATABASE_URL;
  if (!app || !owner) {
    throw new Error(
      "Integration tests need TEST_DATABASE_URL and TEST_MIGRATION_DATABASE_URL (see .env.example)",
    );
  }
  if (!/test/.test(new URL(app).pathname)) {
    throw new Error("TEST_DATABASE_URL must point at a database whose name contains 'test'");
  }
  return { app, owner };
}

export function createTestDb(): Db {
  return createDb({ url: testDatabaseUrls().app, poolSize: 5 });
}

/** Creates a company with a random slug and an owner (fake data). */
export async function createTestOrganization(db: Db, label = "Test Co") {
  const suffix = randomUUID().slice(0, 8);
  return createOrganizationWithOwner(db, {
    name: `${label} ${suffix}`,
    slug: `test-${suffix}`,
    owner: { email: `owner-${suffix}@example.com`, name: `${label} Owner` },
  });
}
