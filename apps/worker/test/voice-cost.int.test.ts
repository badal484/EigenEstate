/**
 * Telephone cost from the Plivo trunk's call records: saved on the matching call, in paise, once;
 * a record that fits no call or two calls changes nothing; running again changes nothing.
 */
import { randomUUID } from "node:crypto";
import type { Db } from "@eigen/db";
import { createTestDb, createTestOrganization } from "@eigen/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeTrunkRecords } from "../src/notify/adapters/plivo-trunk.ts";
import { runTelephonyCosts } from "../src/voice-cost.ts";
import { testLogger } from "./helpers.ts";

let db: Db;
let orgId: string;
let otherOrgId: string;

beforeAll(async () => {
  db = createTestDb();
  orgId = (await createTestOrganization(db, "Worker Telephony Cost")).organization.id;
  otherOrgId = (await createTestOrganization(db, "Worker Telephony Other")).organization.id;
});
afterAll(async () => db?.disconnect());

async function outboundCall(org: string, to: string, startedAt: Date) {
  return db.withOrg(org, (tx) =>
    tx.call.create({
      data: {
        organizationId: org,
        direction: "OUTBOUND",
        mode: "PHONE",
        status: "COMPLETED",
        fromNumber: "+919000098002",
        toNumber: to,
        roomName: `call-${randomUUID()}`,
        providerCallId: `fake-sip-${randomUUID()}`,
        startedAt,
        createdAt: startedAt,
      },
    }),
  );
}
const cost = (org: string, id: string) =>
  db
    .withOrg(org, (tx) => tx.call.findUniqueOrThrow({ where: { id } }))
    .then((c) => c.telephonyMinor);

describe("telephony costs", () => {
  it("saves each record's cost on its call, in paise, and a second run changes nothing", async () => {
    const t0 = new Date(Date.now() - 30 * 60_000);
    const at = (s: number) => new Date(t0.getTime() + s * 1000);
    // Fictional numbers in the test series, unique to this test run.
    const n = String(Math.floor(Math.random() * 1e5)).padStart(5, "0");
    const a = await outboundCall(orgId, `+9190000${n}1`, t0);
    const b = await outboundCall(otherOrgId, `+9190000${n}2`, t0);
    const twinA = await outboundCall(orgId, `+9190000${n}3`, t0);
    const twinB = await outboundCall(orgId, `+9190000${n}3`, at(20));
    const records = fakeTrunkRecords([
      { toNumber: `9190000${n}1`, initiatedAt: at(4), totalUsd: "0.00238" },
      { toNumber: `9190000${n}2`, initiatedAt: at(3), totalUsd: "1.00000" },
      { toNumber: `9190000${n}3`, initiatedAt: at(25), totalUsd: "0.50000" },
      { toNumber: `9190000${n}9`, initiatedAt: at(5), totalUsd: "0.50000" },
    ]);
    const deps = { db, records, inrPerUsd: "96.50", logger: testLogger().logger };

    const first = await runTelephonyCosts(deps, new Date(t0.getTime() - 60_000));
    expect(first.records).toBe(4);
    expect(await cost(orgId, a.id)).toBe(23n);
    expect(await cost(otherOrgId, b.id)).toBe(9650n);
    // Two calls fit one record: neither gets it.
    expect(await cost(orgId, twinA.id)).toBe(0n);
    expect(await cost(orgId, twinB.id)).toBe(0n);

    const again = await runTelephonyCosts(deps, new Date(t0.getTime() - 60_000));
    expect(again.updated).toBe(0);
    expect(await cost(orgId, a.id)).toBe(23n);
  });
});
