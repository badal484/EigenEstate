import type { Db } from "@eigen/db";
import { callbackScheduleHandler, importConfirmedHandler, optionsRequestHandler } from "./crm.ts";
import { createNotifyHandlers, type NotifyHandlerDeps } from "./notify.ts";
import { createEmailHandlers, type EmailDeps } from "./emails.ts";
import { auditOrganizationCreated } from "./organization-created.ts";
import { type AdvisorWorkerDeps, createAdvisorHandlers } from "../advisor.ts";
import { createVoiceHandlers, type VoiceWorkerDeps } from "../voice.ts";
import { type CampaignWorkerDeps, createCampaignHandlers } from "../campaigns.ts";
import { createDocumentHandlers } from "../documents.ts";
import { type BillingWorkerDeps, createBillingHandlers } from "../billing.ts";
import { type SupportWorkerDeps, createSupportHandlers } from "../support.ts";
import { createPrivacyHandlers, type PrivacyWorkerDeps } from "./privacy.ts";
import { HandlerRegistry } from "./types.ts";

export * from "./types.ts";
export type { EmailDeps } from "./emails.ts";

/** All event handlers. New modules register theirs here. */
export function createHandlerRegistry(
  deps: {
    email?: EmailDeps;
    db?: Db;
    notify?: NotifyHandlerDeps;
    advisor?: AdvisorWorkerDeps;
    voice?: VoiceWorkerDeps;
    campaigns?: CampaignWorkerDeps;
    billing?: BillingWorkerDeps;
    support?: SupportWorkerDeps;
    privacy?: PrivacyWorkerDeps;
  } = {},
): HandlerRegistry {
  const registry = new HandlerRegistry()
    .register(auditOrganizationCreated)
    .register(callbackScheduleHandler)
    .register(optionsRequestHandler);
  if (deps.email) {
    for (const handler of createEmailHandlers(deps.email)) registry.register(handler);
  }
  if (deps.notify) {
    for (const handler of createNotifyHandlers(deps.notify)) registry.register(handler);
  }
  if (deps.db) {
    registry.register(importConfirmedHandler(deps.db));
    for (const handler of createDocumentHandlers()) registry.register(handler);
  }
  if (deps.advisor) {
    for (const handler of createAdvisorHandlers(deps.advisor)) registry.register(handler);
  }
  if (deps.voice) {
    for (const handler of createVoiceHandlers(deps.voice)) registry.register(handler);
  }
  if (deps.campaigns) {
    for (const handler of createCampaignHandlers(deps.campaigns)) registry.register(handler);
  }
  if (deps.billing) {
    for (const handler of createBillingHandlers(deps.billing)) registry.register(handler);
  }
  if (deps.support) {
    for (const handler of createSupportHandlers(deps.support)) registry.register(handler);
  }
  if (deps.privacy) {
    for (const handler of createPrivacyHandlers(deps.privacy)) registry.register(handler);
  }
  return registry;
}
