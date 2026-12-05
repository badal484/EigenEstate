import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EVENT_TYPES, isEventType, parseEventPayload } from "../src/events.ts";

describe("events", () => {
  it("validates organization.created payloads", () => {
    const payload = {
      organizationId: "6f1c1c1e-1d1a-4c55-9a43-6a1b3c1d2e3f",
      name: "Demo Realty",
      slug: "demo-realty",
      createdByUserId: null,
    };
    expect(parseEventPayload("organization.created", payload)).toEqual(payload);
    expect(() => parseEventPayload("organization.created", { name: "x" })).toThrow();
  });

  it("knows which event types exist", () => {
    expect(isEventType("organization.created")).toBe(true);
    expect(isEventType("toString")).toBe(false);
  });

  it("every event is listed in docs/events.md", () => {
    const doc = readFileSync(new URL("../../../docs/events.md", import.meta.url), "utf8");
    const missing = EVENT_TYPES.filter((type) => !doc.includes(`| \`${type}\` `));
    expect(missing).toEqual([]);
  });
});
