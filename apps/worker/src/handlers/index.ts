import { createEmailHandlers, type EmailDeps } from "./emails.ts";
import { auditOrganizationCreated } from "./organization-created.ts";
import { HandlerRegistry } from "./types.ts";

export * from "./types.ts";
export type { EmailDeps } from "./emails.ts";

/** All event handlers. New modules register theirs here. */
export function createHandlerRegistry(deps: { email?: EmailDeps } = {}): HandlerRegistry {
  const registry = new HandlerRegistry().register(auditOrganizationCreated);
  if (deps.email) for (const handler of createEmailHandlers(deps.email)) registry.register(handler);
  return registry;
}
