import type { Db } from "@eigen/db";
import { importConfirmedHandler, siteVisitReminderHandler } from "./crm.ts";
import { createEmailHandlers, type EmailDeps } from "./emails.ts";
import { auditOrganizationCreated } from "./organization-created.ts";
import { HandlerRegistry } from "./types.ts";

export * from "./types.ts";
export type { EmailDeps } from "./emails.ts";

/** All event handlers. New modules register theirs here. */
export function createHandlerRegistry(deps: { email?: EmailDeps; db?: Db } = {}): HandlerRegistry {
  const registry = new HandlerRegistry().register(auditOrganizationCreated);
  if (deps.email) {
    for (const handler of createEmailHandlers(deps.email)) registry.register(handler);
    registry.register(siteVisitReminderHandler(deps.email));
  }
  if (deps.db) registry.register(importConfirmedHandler(deps.db));
  return registry;
}
