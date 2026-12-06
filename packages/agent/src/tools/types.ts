import type { DndRegistry, EncryptionService, EventActor, TenantTx } from "@eigen/db";
import type { z } from "zod";
import type { EmbeddingAdapter } from "../embeddings/index.ts";

export const ADVISOR_CHANNELS = ["WHATSAPP", "WEB_CHAT", "PLAYGROUND", "VOICE"] as const;
export type AdvisorChannel = (typeof ADVISOR_CHANNELS)[number];

/**
 * What the advisor may do, per tool. Each tool needs one of these; each channel grants a set
 * (ADVISOR_CHANNEL_PERMISSIONS). Separate from team permissions: the advisor is not a member.
 */
export const ADVISOR_PERMISSIONS = [
  "advisor.catalogue.read",
  "advisor.knowledge.read",
  "advisor.crm.write",
  "advisor.visits.manage",
  "advisor.media.send",
  "advisor.customer.verify",
  "advisor.customer.read",
  "advisor.handover",
  // Buyer service requests (Prompt 10)
  "advisor.service.manage",
] as const;
export type AdvisorPermission = (typeof ADVISOR_PERMISSIONS)[number];

export const ADVISOR_CHANNEL_PERMISSIONS: Record<AdvisorChannel, readonly AdvisorPermission[]> = {
  WHATSAPP: ADVISOR_PERMISSIONS,
  WEB_CHAT: ADVISOR_PERMISSIONS,
  VOICE: ADVISOR_PERMISSIONS,
  // The playground runs every tool as a dry run (rolled back), so nothing is ever sent.
  PLAYGROUND: ADVISOR_PERMISSIONS,
};

export interface AdvisorServices {
  embeddings: EmbeddingAdapter;
  /** A short-lived signed download link for a shareable file. */
  mediaLink(input: { organizationId: string; fileId: string }): string;
  /** Shared rate limit (true = allowed). Keys are hashed by the caller's implementation. */
  rateLimit(key: string, limit: number, windowMs: number): Promise<boolean>;
  /** Pepper for one-time code hashes. */
  codeSecret: string;
  /** Tests only: a fixed one-time code instead of a random one. */
  generateCode?: () => string;
  dnd?: DndRegistry;
  /** Seals one-time codes for the worker (see HubOptions.encryption). Without it no code is sent. */
  encryption?: Pick<EncryptionService, "encrypt">;
}

export interface SessionInfo {
  id: string;
  channel: AdvisorChannel;
  contactId: string | null;
  verified: boolean;
  locale: string;
  conversationId: string | null;
  widgetSessionId: string | null;
}

/** Side effects a tool asks the runtime to carry out after the turn. */
export interface ToolEffects {
  media: Array<{ fileId: string; fileName: string; contentType: string; url: string }>;
  handover: { reason: string; summary: string | null; needs: string | null } | null;
  /** verify_customer linked the conversation to this contact. */
  verifiedContactId: string | null;
  /** Knowledge passages that carried instructions aimed at the AI (withheld from the model). */
  injectedSources: string[];
}

export const emptyEffects = (): ToolEffects => ({
  media: [],
  handover: null,
  verifiedContactId: null,
  injectedSources: [],
});

export interface ToolContext {
  /** The advisor's transaction (db.withAdvisor): RLS limits it to this customer. */
  tx: TenantTx;
  orgId: string;
  session: SessionInfo;
  /** The customer message being answered (masked text, as stored) and its id. */
  customerMessage: { id: string | null; text: string };
  now: Date;
  /** Playground: the transaction is rolled back and nothing is sent. */
  dryRun: boolean;
  actor: EventActor;
  services: AdvisorServices;
  effects: ToolEffects;
}

export class ToolFailure extends Error {
  constructor(
    public readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = "ToolFailure";
  }
}

export interface ToolDefinition<I = unknown, O = unknown> {
  name: string;
  /** For the model: what it does and when to use it. */
  description: string;
  input: z.ZodType<I>;
  output: z.ZodType<O>;
  permission: AdvisorPermission;
  /** Needs a customer linked to the conversation. */
  needsContact: boolean;
  /** Needs a customer who proved who they are (WhatsApp number or one-time code). */
  needsVerified: boolean;
  run(ctx: ToolContext, input: I): Promise<O>;
}

export function defineTool<I, O>(def: ToolDefinition<I, O>): ToolDefinition<I, O> {
  return def;
}
