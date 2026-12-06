import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { TenantTx } from "@eigen/db";
import { assertNotLastOwner } from "../src/routes/team.ts";

const SRC = fileURLToPath(new URL("../src", import.meta.url));

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });
}

/**
 * Request code should act as the signed-in member (withMember) or person (withUser).
 * The stronger contexts are allowed only where they are needed:
 *  - withContext (system): sign-up, email links and invitation acceptance, where the
 *    person is not yet a member or not yet signed in; the public website form, where the
 *    visitor is nobody's member (the company comes from the site key); the web chat widget
 *    (signed widget token), the voice gateway (service token + signed call token) and the
 *    signed LiveKit and Plivo webhooks (the company comes from the call, never from the body);
 *    a staff credit note, written in the company's context after the staff action is audited;
 *    staff ticket work (replies, status, merges), audited first and touching only the
 *    company's support tables; the development email-in simulators (company from the address);
 *  - withSupport: the platform support view;
 *  - withOrg: nowhere in the API.
 */
const ALLOWED: Record<string, string[]> = {
  ".withOrg(": [],
  ".withContext(": [
    "routes/auth.ts",
    "routes/invitations.ts",
    "routes/crm/lead-capture.ts",
    "routes/notify/public.ts",
    "routes/advisor/public.ts",
    "routes/advisor/internal.ts",
    "routes/voice/internal.ts",
    "routes/voice/webhooks.ts",
    "routes/billing/platform.ts",
    "routes/support/staff.ts",
    "routes/support/email.ts",
  ],
  ".withSupport(": ["routes/platform.ts"],
};

describe("database context guard", () => {
  for (const [call, allowed] of Object.entries(ALLOWED)) {
    it(`${call} is used only in: ${allowed.join(", ") || "(nowhere)"}`, () => {
      const users = files(SRC)
        .filter((f) => readFileSync(f, "utf8").includes(call))
        .map((f) => relative(SRC, f));
      expect(users.filter((u) => !allowed.includes(u))).toEqual([]);
    });
  }
});

describe("last owner rule", () => {
  const tx = (owners: number) =>
    ({ membership: { count: async () => owners } }) as unknown as TenantTx;
  it("refuses to demote, deactivate or remove the only active owner", async () => {
    await expect(
      assertNotLastOwner(tx(1), { role: "OWNER", status: "ACTIVE" }),
    ).rejects.toMatchObject({
      code: "LAST_OWNER",
    });
    await expect(
      assertNotLastOwner(tx(2), { role: "OWNER", status: "ACTIVE" }),
    ).resolves.toBeUndefined();
    await expect(
      assertNotLastOwner(tx(1), { role: "ADMIN", status: "ACTIVE" }),
    ).resolves.toBeUndefined();
    await expect(
      assertNotLastOwner(tx(1), { role: "OWNER", status: "DEACTIVATED" }),
    ).resolves.toBeUndefined();
  });
});
