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

  it("registers email handlers when an email sender is given", () => {
    const registry = createHandlerRegistry({
      email: { sender: { send: async () => {} }, appBaseUrl: "http://localhost:5173" },
    });
    for (const type of [
      "user.signed_up",
      "user.verification_requested",
      "user.password_reset_requested",
      "member.invited",
      "member.invite_resent",
      "auth.login_succeeded",
      "ownership.transferred",
      "support_access.granted",
    ]) {
      expect(registry.handlersFor(type).length, type).toBe(1);
    }
  });

  it("refuses the same handler twice", () => {
    const registry = new HandlerRegistry().register(auditOrganizationCreated);
    expect(() => registry.register(auditOrganizationCreated)).toThrow(/already registered/);
  });
});
