import { auditOrganizationCreated } from "./organization-created.ts";
import { HandlerRegistry } from "./types.ts";

export * from "./types.ts";

/** All event handlers. New modules register theirs here. */
export function createHandlerRegistry(): HandlerRegistry {
  return new HandlerRegistry().register(auditOrganizationCreated);
}
