import { describe, expect, it } from "vitest";
import { noneExternalCrmAdapter } from "../src/crm/external-sync.ts";

describe("external CRM sync", () => {
  it("the 'none' adapter sends nothing and brings nothing in", async () => {
    const orgId = "11111111-1111-4111-8111-111111111111";
    const fact = {
      eventId: "e1",
      type: "contact.created",
      organizationId: orgId,
      occurredAt: new Date(),
      payload: {},
    };
    expect(noneExternalCrmAdapter.name).toBe("none");
    expect(await noneExternalCrmAdapter.pushFacts(orgId, [fact, fact])).toEqual({ pushed: 0 });
    expect(await noneExternalCrmAdapter.pullChanges(orgId, new Date(0))).toEqual([]);
  });
});
