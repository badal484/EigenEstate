import type { Db } from "@eigen/db";
import { z } from "zod";
import { type MaskVault, unmask } from "../guardrails/mask.ts";
import type { ToolSpec } from "../model/types.ts";
import {
  cancelSiteVisit,
  getVisitSlots,
  rescheduleSiteVisit,
  scheduleSiteVisit,
} from "./visits.ts";
import { getPriceQuote, getProjectDetails, searchProperties } from "./catalogue.ts";
import {
  createEnquiryTool,
  handoffToHuman,
  recordConsentTool,
  scheduleCallbackTool,
  updateRequirements,
} from "./crm.ts";
import {
  getMyBookingSummary,
  getMyDocumentAnswer,
  getNextPayment,
  searchKnowledgeTool,
  sendMedia,
  verifyCustomer,
} from "./customer.ts";
import { createServiceRequestTool, getServiceRequestStatus } from "./service.ts";
import {
  ADVISOR_CHANNEL_PERMISSIONS,
  type AdvisorChannel,
  type ToolContext,
  type ToolDefinition,
  ToolFailure,
} from "./types.ts";

export * from "./types.ts";
export { PRICE_NOTE } from "./catalogue.ts";
export {
  type CallFactsInput,
  callbackSummary,
  callFactsInput,
  HANDOVER_REASONS,
  requirementInput,
  type RequirementInput,
  saveCallFacts,
  toRequirement,
} from "./crm.ts";
export { CODE_MAX_ATTEMPTS, CODE_TTL_MS, hashCode } from "./customer.ts";
export { openVisitSlots } from "./visits.ts";

/** Every tool, defined once. The chat runtime, the playground and the voice agent use these. */
export const ADVISOR_TOOLS: readonly ToolDefinition<never, unknown>[] = [
  searchProperties,
  getProjectDetails,
  getPriceQuote,
  searchKnowledgeTool,
  updateRequirements,
  scheduleCallbackTool,
  createEnquiryTool,
  getVisitSlots,
  scheduleSiteVisit,
  rescheduleSiteVisit,
  cancelSiteVisit,
  sendMedia,
  recordConsentTool,
  handoffToHuman,
  verifyCustomer,
  getMyBookingSummary,
  getMyDocumentAnswer,
  getNextPayment,
  createServiceRequestTool,
  getServiceRequestStatus,
] as unknown as ToolDefinition<never, unknown>[];

export const TOOL_NAMES = ADVISOR_TOOLS.map((t) => t.name);
export const findTool = (name: string) => ADVISOR_TOOLS.find((t) => t.name === name);

/** JSON Schema of a tool's input, as sent to the model and to the voice agent. */
export function toolInputSchema(tool: ToolDefinition<never, unknown>): Record<string, unknown> {
  const schema = z.toJSONSchema(tool.input, { io: "input", unrepresentable: "any" }) as Record<
    string,
    unknown
  >;
  delete schema.$schema;
  return schema;
}

/** The tools a channel may use, in the model's format. */
export function toolSpecs(channel: AdvisorChannel): ToolSpec[] {
  const allowed = new Set(ADVISOR_CHANNEL_PERMISSIONS[channel]);
  return ADVISOR_TOOLS.filter((t) => allowed.has(t.permission)).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: toolInputSchema(t),
  }));
}

export interface ToolCallResult {
  name: string;
  ok: boolean;
  /** JSON text for the model. */
  content: string;
  output: unknown;
  errorCode: string | null;
  ms: number;
}

export type GatewayContext = Omit<ToolContext, "tx"> & { db: Db; vault?: MaskVault };

class DryRunRollback extends Error {
  constructor(public readonly value: unknown) {
    super("dry run");
  }
}

const json = (value: unknown) =>
  JSON.stringify(value, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v));

/**
 * THE tool gateway: checks the channel's permission, whether the tool needs a linked and
 * verified customer, turns placeholders back into real values, validates the input, runs the
 * tool in the advisor's own database scope (one transaction per call; rolled back in the
 * playground) and validates the output. Errors come back as a result for the model, never as
 * an exception, so one failed tool does not end the turn.
 */
export async function executeTool(
  g: GatewayContext,
  name: string,
  rawInput: unknown,
): Promise<ToolCallResult> {
  const started = Date.now();
  const fail = (errorCode: string, message: string): ToolCallResult => ({
    name,
    ok: false,
    content: json({ error: errorCode, message }),
    output: null,
    errorCode,
    ms: Date.now() - started,
  });
  const tool = findTool(name);
  if (!tool) return fail("UNKNOWN_TOOL", "no tool with this name");
  if (!ADVISOR_CHANNEL_PERMISSIONS[g.session.channel].includes(tool.permission)) {
    return fail("NOT_ALLOWED", "this tool is not available in this channel");
  }
  if (tool.needsContact && !g.session.contactId) {
    return fail(
      "NEEDS_CUSTOMER",
      "ask for the customer's phone number and verify it first (verify_customer)",
    );
  }
  if (tool.needsVerified && !g.session.verified) {
    return fail("NEEDS_VERIFICATION", "verify the customer first (verify_customer)");
  }
  const parsed = tool.input.safeParse(g.vault ? unmask(rawInput, g.vault) : rawInput);
  if (!parsed.success) {
    return fail(
      "INVALID_INPUT",
      parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    );
  }
  const { db, vault: _vault, ...base } = g;
  try {
    let output: unknown;
    try {
      output = await db.withAdvisor(
        { orgId: g.orgId, contactId: g.session.contactId, sessionId: g.session.id },
        async (tx) => {
          const value = await tool.run({ ...base, tx }, parsed.data);
          if (g.dryRun) throw new DryRunRollback(value);
          return value;
        },
      );
    } catch (error) {
      if (!(error instanceof DryRunRollback)) throw error;
      output = error.value;
    }
    const checked = tool.output.safeParse(output);
    if (!checked.success) return fail("BAD_OUTPUT", "the tool returned an unexpected result");
    return {
      name,
      ok: true,
      content: json(checked.data),
      output: checked.data,
      errorCode: null,
      ms: Date.now() - started,
    };
  } catch (error) {
    if (error instanceof ToolFailure) return fail(error.code, error.message);
    const code = (error as { code?: string })?.code;
    if (code === "NOT_FOUND" || code === "VERSION_CONFLICT" || code === "DUPLICATE_CONTACT") {
      return fail(code, "the request could not be completed");
    }
    // Unexpected: logged by the caller with the tool name only (no personal data).
    return {
      ...fail("TOOL_ERROR", "the tool failed; offer to pass the question to the team"),
      output: error,
    };
  }
}
