/**
 * One company's clean-up for leads imported before the import had a Project column (ADR 0084):
 * the project each person enquired about was put in the contact's Notes. This reads those notes
 * the way the import reads a Project cell, adds each missing project once (REPRESENTED, the
 * company's first service city) and links every person's enquiry to it, so the advisor names
 * the project on calls. Notes are left as they are. Running it twice changes nothing.
 *
 *   pnpm --filter @eigen/db projects-from-notes --org <organization id>          (list only)
 *   pnpm --filter @eigen/db projects-from-notes --org <organization id> --apply  (write)
 *
 * Use it only for a company whose notes hold just the project name: check the list first.
 */
import { parseArgs } from "node:util";
import { parseEnv, postgresUrl, projectKey, projectNameFromCell } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import { z } from "zod";
import { createDb } from "../src/client.ts";
import { linkEnquiredProject } from "../src/crm/imports.ts";
import { emitEvent, SYSTEM_ACTOR } from "../src/outbox.ts";

loadDotEnv();
const env = loadConfigOrExit(() => parseEnv(z.object({ DATABASE_URL: postgresUrl })));
const { values } = parseArgs({
  options: { org: { type: "string" }, apply: { type: "boolean", default: false } },
});
const orgId = z.uuid().safeParse(values.org);
if (!orgId.success) {
  console.error("Usage: projects-from-notes --org <organization id> [--apply]");
  process.exit(1);
}

// About a thousand links run in one transaction: all or nothing.
const db = createDb({ url: env.DATABASE_URL, transactionTimeoutMs: 600_000 });
try {
  await db.withOrg(orgId.data, async (tx) => {
    const contacts = await tx.contact.findMany({
      where: { mergedIntoId: null, notes: { not: null } },
      select: { id: true, notes: true, ownerUserId: true },
    });
    // Group the spellings of one project; the name used is the one written most often.
    const groups = new Map<string, { spellings: Map<string, number>; contactIds: string[] }>();
    let ignored = 0;
    for (const c of contacts) {
      const name = projectNameFromCell(c.notes ?? "");
      if (!name) {
        ignored++;
        continue;
      }
      const key = projectKey(name);
      const g = groups.get(key) ?? {
        spellings: new Map<string, number>(),
        contactIds: [] as string[],
      };
      g.spellings.set(name, (g.spellings.get(name) ?? 0) + 1);
      g.contactIds.push(c.id);
      groups.set(key, g);
    }
    const existing = new Map(
      (await tx.project.findMany({ select: { id: true, name: true } })).map((p) => [
        projectKey(p.name),
        p.id,
      ]),
    );
    const settings = await tx.advisorSettings.findUnique({
      where: { organizationId: orgId.data },
    });
    const city = settings?.serviceCities[0] ?? "Not set";
    const owners = new Map(contacts.map((c) => [c.id, c.ownerUserId]));

    const plan = [...groups.entries()]
      .map(([key, g]) => ({
        key,
        name: [...g.spellings.entries()].sort((a, b) => b[1] - a[1])[0]![0],
        spellings: g.spellings.size,
        contactIds: g.contactIds,
        projectId: existing.get(key) ?? null,
      }))
      .sort((a, b) => b.contactIds.length - a.contactIds.length);
    for (const p of plan) {
      console.log(
        `${String(p.contactIds.length).padStart(5)}  ${p.projectId ? "existing" : "new     "}  ${p.name}` +
          (p.spellings > 1 ? `  (${p.spellings} spellings)` : ""),
      );
    }
    console.log(
      `${plan.length} projects (${plan.filter((p) => !p.projectId).length} new) for ` +
        `${plan.reduce((n, p) => n + p.contactIds.length, 0)} contacts; ${ignored} notes name no ` +
        `project; city for new projects: ${city}`,
    );
    if (!values.apply) {
      console.log("List only. Run again with --apply to write.");
      return;
    }

    const counts = { opened: 0, linked: 0, already: 0, projects: 0 };
    for (const p of plan) {
      let projectId = p.projectId;
      if (!projectId) {
        const created = await tx.project.create({
          data: { organizationId: orgId.data, name: p.name, city, relationship: "REPRESENTED" },
        });
        await emitEvent(tx, {
          type: "project.created",
          organizationId: orgId.data,
          payload: { projectId: created.id },
          actor: SYSTEM_ACTOR,
        });
        projectId = created.id;
        counts.projects++;
      }
      for (const contactId of p.contactIds) {
        const r = await linkEnquiredProject(
          tx,
          orgId.data,
          contactId,
          projectId,
          owners.get(contactId) ?? null,
          SYSTEM_ACTOR,
        );
        counts[r]++;
      }
    }
    console.log(
      `Done: ${counts.projects} projects added; enquiries opened ${counts.opened}, ` +
        `linked ${counts.linked}, already linked ${counts.already}.`,
    );
  });
} finally {
  await db.disconnect();
}
