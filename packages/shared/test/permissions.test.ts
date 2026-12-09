import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canAssignRole,
  canManageMember,
  hasPermission,
  PERMISSIONS,
  renderPermissionMatrix,
  ROLE_PERMISSIONS,
} from "../src/permissions.ts";
import { MEMBERSHIP_ROLES } from "../src/roles.ts";

describe("permission matrix", () => {
  it("docs/permissions.md shows the same table as the code", () => {
    const doc = readFileSync(new URL("../../../docs/permissions.md", import.meta.url), "utf8");
    expect(doc).toContain(renderPermissionMatrix());
  });

  it("is exactly this table (update docs/permissions.md when it changes)", () => {
    const table = renderPermissionMatrix();
    console.log(`\n${table}\n`);
    expect(table).toBe(
      [
        "permission               | OWNER           | ADMIN           | MANAGER         | AGENT           | CHANNEL_PARTNER | VIEWER",
        "org.view                 | yes             | yes             | yes             | yes             | yes             | yes",
        "org.edit                 | yes             | yes             | -               | -               | -               | -",
        "onboarding.manage        | yes             | yes             | -               | -               | -               | -",
        "team.view                | yes             | yes             | yes             | yes             | -               | yes",
        "team.invite              | yes             | yes             | yes             | -               | -               | -",
        "team.manage              | yes             | yes             | -               | -               | -               | -",
        "ownership.transfer       | yes             | -               | -               | -               | -               | -",
        "settings.security.view   | yes             | yes             | -               | -               | -               | -",
        "settings.security.edit   | yes             | yes             | -               | -               | -               | -",
        "audit.view               | yes             | yes             | -               | -               | -               | -",
        "billing.view             | yes             | -               | -               | -               | -               | -",
        "billing.manage           | yes             | -               | -               | -               | -               | -",
        "privacy.view             | yes             | yes             | -               | -               | -               | -",
        "privacy.export.request   | yes             | yes             | -               | -               | -               | -",
        "privacy.deletion.request | yes             | -               | -               | -               | -               | -",
        "support_access.manage    | yes             | yes             | -               | -               | -               | -",
        "crm.records.view_all     | yes             | yes             | yes             | -               | -               | yes",
        "crm.records.view_own     | -               | -               | -               | yes             | yes             | -",
        "crm.contacts.view        | yes             | yes             | yes             | yes             | yes             | yes",
        "crm.contacts.edit        | yes             | yes             | yes             | yes             | -               | -",
        "crm.contacts.merge       | yes             | yes             | yes             | -               | -               | -",
        "crm.assign               | yes             | yes             | yes             | -               | -               | -",
        "crm.consent.record       | yes             | yes             | yes             | yes             | -               | -",
        "crm.consent.on_add       | yes             | -               | -               | -               | -               | -",
        "crm.suppression.manage   | yes             | yes             | yes             | -               | -               | -",
        "crm.deals.view           | yes             | yes             | yes             | yes             | yes             | yes",
        "crm.deals.edit           | yes             | yes             | yes             | yes             | -               | -",
        "crm.import               | yes             | yes             | yes             | -               | -               | -",
        "crm.export               | yes             | yes             | yes             | -               | -               | -",
        "crm.export.full          | yes             | yes             | -               | -               | -               | -",
        "crm.settings.manage      | yes             | yes             | -               | -               | -               | -",
        "teams.manage             | yes             | yes             | -               | -               | -               | -",
        "properties.view          | yes             | yes             | yes             | yes             | yes             | yes",
        "properties.edit          | yes             | yes             | yes             | -               | -               | -",
        "prices.manage            | yes             | yes             | -               | -               | -               | -",
        "units.hold               | yes             | yes             | yes             | yes             | -               | -",
        "bookings.create          | yes             | yes             | yes             | yes             | -               | -",
        "bookings.cancel          | yes             | yes             | yes             | -               | -               | -",
        "bookings.payments.record | yes             | yes             | yes             | -               | -               | -",
        "partners.view            | yes             | yes             | yes             | yes             | -               | yes",
        "partners.manage          | yes             | yes             | yes             | -               | -               | -",
        "leads.register           | yes             | yes             | yes             | -               | yes             | -",
        "messages.view            | yes             | yes             | yes             | yes             | -               | yes",
        "messages.send            | yes             | yes             | yes             | yes             | -               | -",
        "templates.manage         | yes             | yes             | yes             | -               | -               | -",
        "templates.approve        | yes             | yes             | -               | -               | -               | -",
        "channels.manage          | yes             | yes             | -               | -               | -               | -",
        "inbox.view               | yes             | yes             | yes             | yes             | -               | yes",
        "inbox.reply              | yes             | yes             | yes             | yes             | -               | -",
        "inbox.assign             | yes             | yes             | yes             | -               | -               | -",
        "advisor.manage           | yes             | yes             | -               | -               | -               | -",
        "advisor.knowledge.manage | yes             | yes             | yes             | -               | -               | -",
        "advisor.playground       | yes             | yes             | yes             | -               | -               | -",
        "advisor.review           | yes             | yes             | yes             | yes             | -               | -",
        "advisor.dashboard.view   | yes             | yes             | yes             | -               | -               | yes",
        "voice.manage             | yes             | yes             | -               | -               | -               | -",
        "voice.calls.view         | yes             | yes             | yes             | yes             | -               | yes",
        "voice.call               | yes             | yes             | yes             | yes             | -               | -",
        "voice.test               | yes             | yes             | -               | -               | -               | -",
        "campaigns.view           | yes             | yes             | yes             | yes             | -               | yes",
        "campaigns.manage         | yes             | yes             | yes             | -               | -               | -",
        "campaigns.approve        | yes             | yes             | -               | -               | -               | -",
        "campaigns.export         | yes             | yes             | yes             | -               | -               | -",
        "audiences.manage         | yes             | yes             | yes             | yes             | -               | -",
        "journeys.manage          | yes             | yes             | yes             | -               | -               | -",
        "journeys.migrate         | yes             | yes             | -               | -               | -               | -",
        "outbound.settings        | yes             | yes             | -               | -               | -               | -",
        "documents.view           | yes             | yes             | yes             | yes             | yes             | yes",
        "documents.upload         | yes             | yes             | yes             | yes             | yes             | -",
        "documents.review         | yes             | yes             | yes             | yes             | -               | -",
        "documents.view_identity  | yes             | yes             | -               | -               | -               | -",
        "deadlines.manage         | yes             | yes             | yes             | yes             | -               | -",
        "brokerage.view           | yes             | yes             | yes             | -               | yes             | yes",
        "brokerage.manage         | yes             | yes             | yes             | -               | -               | -",
        "support.tickets.view     | yes             | yes             | yes             | yes             | -               | yes",
        "support.tickets.create   | yes             | yes             | yes             | yes             | -               | -",
        "service_desk.view        | yes             | yes             | yes             | yes             | -               | yes",
        "service_desk.manage      | yes             | yes             | yes             | yes             | -               | -",
        "snags.manage             | yes             | yes             | yes             | yes             | -               | -",
        "reports.view             | yes             | yes             | yes             | yes             | yes             | yes",
        "reports.export           | yes             | yes             | yes             | -               | -               | -",
      ].join("\n"),
    );
  });

  it("every role has only known permissions, and OWNER can do every company action", () => {
    for (const role of MEMBERSHIP_ROLES) {
      for (const p of ROLE_PERMISSIONS[role]) expect(PERMISSIONS).toContain(p);
    }
    expect(hasPermission("OWNER", "ownership.transfer")).toBe(true);
    expect(hasPermission("ADMIN", "ownership.transfer")).toBe(false);
  });

  it("roles can only be given at or below one's own level", () => {
    expect(canAssignRole("ADMIN", "ADMIN")).toBe(true);
    expect(canAssignRole("ADMIN", "OWNER")).toBe(false);
    expect(canAssignRole("MANAGER", "AGENT")).toBe(true);
    expect(canAssignRole("MANAGER", "ADMIN")).toBe(false);
    expect(canManageMember("ADMIN", "OWNER")).toBe(false);
    expect(canManageMember("OWNER", "OWNER")).toBe(true);
  });
});
