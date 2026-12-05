import type {
  MessageChannel,
  Prisma,
  TemplateApprovalStatus,
  TemplateVersion,
} from "@prisma/client";
import { STARTER_TEMPLATES, toDltText, type TemplateVariable } from "@eigen/shared";
import type { TenantTx } from "../client.ts";

/**
 * Installs the starter templates (English and Hindi, every channel) in a company. Idempotent:
 * a template key the company already has is left alone, so a company's edits are never
 * overwritten.
 *
 * Approval on install:
 *  - EMAIL versions are APPROVED (no outside approval exists for email);
 *  - WHATSAPP versions are DRAFT until submitted to Meta (the fake provider approves at once);
 *  - SMS versions are DRAFT until the company enters the DLT template id registered for them.
 * `approveForLocalUse` (seed and tests only) approves everything with fake ids.
 */
export async function installStarterTemplates(
  tx: TenantTx,
  organizationId: string,
  options: { approveForLocalUse?: boolean } = {},
): Promise<number> {
  // The worker (on company creation) and the simulator's "connect" can install at the same
  // moment; a per-company lock makes the second wait and then skip what the first created.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`starter-templates:${organizationId}`}))`;
  let installed = 0;
  for (const starter of STARTER_TEMPLATES) {
    const existing = await tx.messageTemplate.findUnique({
      where: { organizationId_key: { organizationId, key: starter.key } },
    });
    if (existing) continue;
    const template = await tx.messageTemplate.create({
      data: {
        organizationId,
        key: starter.key,
        name: starter.key,
        purpose: starter.purpose,
        defaultChannels: starter.defaultChannels,
        allowFallback: true,
        isStarter: true,
      },
    });
    const variables = starter.variables as unknown as Prisma.InputJsonValue;
    const local = options.approveForLocalUse === true;
    const now = new Date();
    for (const locale of ["en", "hi"] as const) {
      const text = starter.texts[locale];
      const versions: Prisma.TemplateVersionUncheckedCreateInput[] = [
        {
          organizationId,
          templateId: template.id,
          channel: "EMAIL",
          locale,
          version: 1,
          status: "APPROVED",
          approvedAt: now,
          subject: text.subject,
          body: text.body,
          variables,
        },
        {
          organizationId,
          templateId: template.id,
          channel: "WHATSAPP",
          locale,
          version: 1,
          status: local ? "APPROVED" : "DRAFT",
          approvedAt: local ? now : null,
          body: text.body,
          variables,
          waCategory: starter.purpose === "MARKETING" ? "MARKETING" : "UTILITY",
          waTemplateName: starter.key,
          waTemplateId: local ? `fake-wa-${starter.key}-${locale}` : null,
        },
        {
          organizationId,
          templateId: template.id,
          channel: "SMS",
          locale,
          version: 1,
          status: local ? "APPROVED" : "DRAFT",
          approvedAt: local ? now : null,
          body: text.sms,
          variables,
          dltText: toDltText(text.sms),
          dltContentType: starter.purpose === "MARKETING" ? "PROMOTIONAL" : "SERVICE_IMPLICIT",
          dltTemplateId: local
            ? `1007${String(installed).padStart(4, "0")}${locale === "en" ? "01" : "02"}`
            : null,
          dltHeader: local ? "EIGENX" : null,
        },
      ];
      for (const data of versions) await tx.templateVersion.create({ data });
    }
    installed++;
  }
  return installed;
}

export const versionVariables = (v: Pick<TemplateVersion, "variables">): TemplateVariable[] =>
  Array.isArray(v.variables) ? (v.variables as unknown as TemplateVariable[]) : [];

/** The newest version per language for a template and channel, among the given statuses. */
export async function newestVersions(
  tx: TenantTx,
  templateId: string,
  channel: MessageChannel,
  statuses: TemplateApprovalStatus[],
): Promise<Map<string, TemplateVersion>> {
  const rows = await tx.templateVersion.findMany({
    where: { templateId, channel, status: { in: statuses } },
    orderBy: { version: "desc" },
  });
  const out = new Map<string, TemplateVersion>();
  for (const r of rows) if (!out.has(r.locale)) out.set(r.locale, r);
  return out;
}

/**
 * Development only: marks the starter WhatsApp and SMS drafts approved with made-up provider
 * ids, so the FAKE channels can send them. Never call this for a real provider.
 */
export async function approveStarterTemplatesForLocalUse(tx: TenantTx): Promise<number> {
  const drafts = await tx.templateVersion.findMany({
    where: {
      status: "DRAFT",
      version: 1,
      channel: { in: ["WHATSAPP", "SMS"] },
      template: { isStarter: true },
    },
    include: { template: { select: { key: true } } },
    orderBy: { createdAt: "asc" },
  });
  let n = 0;
  for (const v of drafts) {
    await tx.templateVersion.update({
      where: { id: v.id },
      data:
        v.channel === "WHATSAPP"
          ? {
              status: "APPROVED",
              approvedAt: new Date(),
              waTemplateId: `fake-wa-${v.template.key}-${v.locale}`,
            }
          : {
              status: "APPROVED",
              approvedAt: new Date(),
              dltTemplateId: `1007${String(n).padStart(6, "0")}${v.locale === "en" ? "01" : "02"}`,
              dltHeader: v.dltHeader ?? "EIGENX",
            },
    });
    n++;
  }
  return n;
}
