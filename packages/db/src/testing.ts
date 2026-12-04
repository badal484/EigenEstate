/**
 * Helpers for integration tests in any package (import from "@eigen/db/testing").
 * They use TEST_DATABASE_URL (app role) and TEST_MIGRATION_DATABASE_URL (owner role).
 */
import { randomUUID } from "node:crypto";
import { loadDotEnv } from "@eigen/shared/node";
import { createDb, type Db } from "./client.ts";
import { createOrganizationWithOwner, createUser } from "./organizations.ts";

export { createUser };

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

/** Creates a verified person with a random example.com email (fake data). */
export async function createTestUser(db: Db, label = "Test Person") {
  const suffix = randomUUID().slice(0, 8);
  return createUser(db, { email: `person-${suffix}@example.com`, name: `${label} ${suffix}` });
}

/** Adds a person to a company with a role (system step, as an accepted invitation would). */
export async function addTestMember(
  db: Db,
  orgId: string,
  userId: string,
  role: "OWNER" | "ADMIN" | "MANAGER" | "AGENT" | "CHANNEL_PARTNER" | "VIEWER",
) {
  return db.withOrg(orgId, (tx) =>
    tx.membership.create({ data: { organizationId: orgId, userId, role } }),
  );
}
