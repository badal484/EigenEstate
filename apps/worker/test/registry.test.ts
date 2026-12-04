import { describe, expect, it } from "vitest";
import { createHandlerRegistry, HandlerRegistry } from "../src/handlers/index.ts";
import { auditOrganizationCreated } from "../src/handlers/organization-created.ts";

describe("handler registry", () => {
  it("registers the organization.created audit handler", () => {
    const names = createHandlerRegistry()
      .handlersFor("organization.created")
      .map((h) => h.name);
    expect(names).toEqual(["audit.organization-created"]);
    expect(createHandlerRegistry().handlersFor("unknown.event")).toEqual([]);
  });

  it("refuses the same handler twice", () => {
    const registry = new HandlerRegistry().register(auditOrganizationCreated);
    expect(() => registry.register(auditOrganizationCreated)).toThrow(/already registered/);
  });
});
