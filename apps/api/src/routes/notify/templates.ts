import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent, sendNotification, type TenantTx } from "@eigen/db";
import type { MessageTemplate, Prisma, TemplateVersion } from "@prisma/client";
import {
  AppError,
  checkDltMatch,
  emailFromText,
  ErrorCode,
  idParamsSchema,
  isSupportedLocale,
  okSchema,
  placeholdersIn,
  RenderError,
  renderText,
  type TemplateVariable,
  templateBodySchema,
  templatePreviewBodySchema,
  templatePreviewSchema,
  templateSchema,
  templateUpdateSchema,
  templateVersionBodySchema,
  templateVersionSchema,
  todayIn,
  toDltText,
  toWhatsappPositional,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { found } from "../crm/common.ts";
import { versionView } from "./common.ts";

const tags = ["templates"];

/** Example values for previews and test sends. */
export function sampleValues(
  variables: readonly TemplateVariable[],
  given: Record<string, string> = {},
) {
  const out: Record<string, string> = { name: "Ravi Kumar", company: "Your company" };
  for (const v of variables) {
    out[v.name] =
      v.type === "money"
        ? "125000000"
        : v.type === "date"
          ? todayIn()
          : v.type === "datetime"
            ? new Date().toISOString()
            : v.type === "phone"
              ? "+919000000000"
              : v.type === "url"
                ? "https://example.com"
                : (out[v.name] ?? v.name.replace(/_/g, " "));
  }
  return { ...out, ...given };
}

/** SMS parts: 160 characters (70 when any character is outside basic Latin, such as Hindi or ₹). */
const smsParts = (text: string) => {
  const unicode = [...text].some((ch) => ch.charCodeAt(0) > 0x7f);
  const per = unicode ? 70 : 160;
  return Math.max(1, Math.ceil(text.length / (text.length > per ? per - (unicode ? 3 : 7) : per)));
};

function assertDeclared(texts: Array<string | null | undefined>, variables: TemplateVariable[]) {
  const declared = new Set([...variables.map((v) => v.name), "name", "company"]);
  for (const t of texts) {
    for (const p of placeholdersIn(t ?? "")) {
      if (!declared.has(p)) {
        throw new AppError(ErrorCode.TEMPLATE_INVALID, {
          details: [{ path: "variables", message: p }],
        });
      }
    }
  }
}

async function templateView(tx: TenantTx, t: MessageTemplate) {
  const versions = await tx.templateVersion.findMany({
    where: { templateId: t.id },
    orderBy: [{ channel: "asc" }, { locale: "asc" }, { version: "desc" }],
  });
  const newest = new Map<string, TemplateVersion>();
  for (const v of versions)
    if (!newest.has(`${v.channel}:${v.locale}`)) newest.set(`${v.channel}:${v.locale}`, v);
  return {
    id: t.id,
    key: t.key,
    name: t.name,
    purpose: t.purpose,
    defaultChannels: t.defaultChannels,
    allowFallback: t.allowFallback,
    isStarter: t.isStarter,
    archived: !!t.archivedAt,
    versions: [...newest.values()].map(versionView),
  };
}

export const templateRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    app.get(
      "/templates",
      { schema: { tags, summary: "Template library", response: { 200: z.array(templateSchema) } } },
      async (req) => {
        const m = requireMember(req, "messages.view");
        return db.withMember(m, async (tx) => {
          const rows = await tx.messageTemplate.findMany({
            orderBy: [{ archivedAt: "asc" }, { key: "asc" }],
          });
          return Promise.all(rows.map((t) => templateView(tx, t)));
        });
      },
    );

    app.get(
      "/templates/:id",
      {
        schema: {
          tags,
          summary: "One template",
          params: idParamsSchema,
          response: { 200: templateSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "messages.view");
        return db.withMember(m, async (tx) =>
          templateView(
            tx,
            found(await tx.messageTemplate.findUnique({ where: { id: req.params.id } })),
          ),
        );
      },
    );

    app.get(
      "/templates/:id/history",
      {
        schema: {
          tags,
          summary: "Every version of a template",
          params: idParamsSchema,
          response: { 200: z.array(templateVersionSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "messages.view");
        return db.withMember(m, async (tx) => {
          found(await tx.messageTemplate.findUnique({ where: { id: req.params.id } }));
          const rows = await tx.templateVersion.findMany({
            where: { templateId: req.params.id },
            orderBy: [{ channel: "asc" }, { locale: "asc" }, { version: "desc" }],
          });
          return rows.map(versionView);
        });
      },
    );

    app.post(
      "/templates",
      {
        schema: {
          tags,
          summary: "New template",
          body: templateBodySchema,
          response: { 200: templateSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "templates.manage");
        return db.withMember(m, async (tx) => {
          const exists = await tx.messageTemplate.findUnique({
            where: { organizationId_key: { organizationId: m.orgId, key: req.body.key } },
          });
          if (exists) throw new AppError(ErrorCode.CONFLICT);
          const t = await tx.messageTemplate.create({
            data: { organizationId: m.orgId, ...req.body },
          });
          await emitEvent(tx, {
            type: "template.created",
            organizationId: m.orgId,
            payload: { templateId: t.id },
            actor: actorOf(m.auth),
          });
          return templateView(tx, t);
        });
      },
    );

    app.put(
      "/templates/:id",
      {
        schema: {
          tags,
          summary: "Change a template's name, channels or fallback",
          params: idParamsSchema,
          body: templateUpdateSchema,
          response: { 200: templateSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "templates.manage");
        return db.withMember(m, async (tx) => {
          found(await tx.messageTemplate.findUnique({ where: { id: req.params.id } }));
          const t = await tx.messageTemplate.update({
            where: { id: req.params.id },
            data: req.body,
          });
          return templateView(tx, t);
        });
      },
    );

    app.post(
      "/templates/:id/archive",
      {
        schema: {
          tags,
          summary: "Archive (or restore) a template",
          params: idParamsSchema,
          body: z.object({ archived: z.boolean() }),
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "templates.manage");
        await db.withMember(m, async (tx) => {
          found(await tx.messageTemplate.findUnique({ where: { id: req.params.id } }));
          await tx.messageTemplate.update({
            where: { id: req.params.id },
            data: { archivedAt: req.body.archived ? new Date() : null },
          });
        });
        return { ok: true as const };
      },
    );

    app.post(
      "/templates/:id/versions",
      {
        schema: {
          tags,
          summary: "New version for one channel and language (approval needed again)",
          params: idParamsSchema,
          body: templateVersionBodySchema,
          response: { 200: templateVersionSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "templates.manage");
        const b = req.body;
        if (b.channel === "EMAIL" && !b.subject) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: [{ path: "subject", message: "REQUIRED" }],
          });
        }
        assertDeclared([b.body, b.subject], b.variables);
        return db.withMember(m, async (tx) => {
          const t = found(await tx.messageTemplate.findUnique({ where: { id: req.params.id } }));
          const last = await tx.templateVersion.findFirst({
            where: { templateId: t.id, channel: b.channel, locale: b.locale },
            orderBy: { version: "desc" },
          });
          const data: Prisma.TemplateVersionUncheckedCreateInput = {
            organizationId: m.orgId,
            templateId: t.id,
            channel: b.channel,
            locale: b.locale,
            version: (last?.version ?? 0) + 1,
            status: "DRAFT",
            subject: b.channel === "EMAIL" ? (b.subject ?? null) : null,
            body: b.body,
            variables: b.variables,
            createdByUserId: m.userId,
          };
          if (b.channel === "WHATSAPP") {
            // Marketing templates are always submitted in Meta's MARKETING category.
            data.waCategory = t.purpose === "MARKETING" ? "MARKETING" : (b.waCategory ?? "UTILITY");
            data.waTemplateName = last?.waTemplateName ?? t.key;
          }
          if (b.channel === "SMS") {
            data.dltTemplateId = b.dltTemplateId ?? null;
            data.dltHeader = b.dltHeader ?? last?.dltHeader ?? null;
            data.dltContentType =
              b.dltContentType ?? (t.purpose === "MARKETING" ? "PROMOTIONAL" : "SERVICE_IMPLICIT");
            data.dltText = b.dltText?.trim() || toDltText(b.body);
          }
          const v = await tx.templateVersion.create({ data });
          await emitEvent(tx, {
            type: "template.version_created",
            organizationId: m.orgId,
            payload: { templateId: t.id, templateVersionId: v.id },
            actor: actorOf(m.auth),
          });
          return versionView(v);
        });
      },
    );

    app.post(
      "/templates/versions/:id/approve",
      {
        schema: {
          tags,
          summary:
            "Approve a version: email and SMS become usable; WhatsApp is submitted to Meta for approval",
          params: idParamsSchema,
          response: { 200: templateVersionSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "templates.approve");
        return db.withMember(m, async (tx) => {
          const v = found(await tx.templateVersion.findUnique({ where: { id: req.params.id } }));
          if (!["DRAFT", "REJECTED"].includes(v.status)) throw new AppError(ErrorCode.CONFLICT);
          let status: "APPROVED" | "SUBMITTED" = "APPROVED";
          if (v.channel === "SMS") {
            const match = checkDltMatch(v.body, v.dltText);
            if (!v.dltTemplateId || !v.dltHeader || !match.ok) {
              throw new AppError(ErrorCode.TEMPLATE_INVALID, {
                details: [{ path: "dlt", message: match.ok ? "NOT_REGISTERED" : match.reason }],
              });
            }
          }
          if (v.channel === "WHATSAPP") status = "SUBMITTED";
          const updated = await tx.templateVersion.update({
            where: { id: v.id },
            data: {
              status,
              submittedAt: status === "SUBMITTED" ? new Date() : v.submittedAt,
              approvedAt: status === "APPROVED" ? new Date() : null,
              approvedByUserId: m.userId,
              rejectionReason: null,
            },
          });
          await emitEvent(tx, {
            type: status === "SUBMITTED" ? "template.submitted" : "template.status_changed",
            organizationId: m.orgId,
            payload:
              status === "SUBMITTED"
                ? { templateVersionId: v.id }
                : { templateVersionId: v.id, status },
            actor: actorOf(m.auth),
          } as Parameters<typeof emitEvent>[1]);
          return versionView(updated);
        });
      },
    );

    app.post(
      "/templates/preview",
      {
        schema: {
          tags,
          summary: "Preview a text with example values, as the customer would see it",
          body: templatePreviewBodySchema,
          response: { 200: templatePreviewSchema },
        },
      },
      async (req) => {
        requireMember(req, "messages.view");
        const b = req.body;
        const locale = isSupportedLocale(b.locale) ? b.locale : "en";
        const values = sampleValues(b.variables, b.values);
        try {
          const text = renderText(b.body, values, b.variables, locale);
          const subject = b.subject ? renderText(b.subject, values, b.variables, locale) : null;
          const email =
            b.channel === "EMAIL"
              ? emailFromText({
                  subject: subject ?? "",
                  text,
                  locale,
                  companyName: values.company!,
                })
              : null;
          return {
            subject,
            text,
            html: email?.html ?? null,
            whatsappText: b.channel === "WHATSAPP" ? toWhatsappPositional(b.body) : null,
            dltText: b.channel === "SMS" ? toDltText(b.body) : null,
            smsParts: b.channel === "SMS" ? smsParts(text) : null,
            error: null,
          };
        } catch (error) {
          if (!(error instanceof RenderError)) throw error;
          return {
            subject: null,
            text: "",
            html: null,
            whatsappText: null,
            dltText: null,
            smsParts: null,
            error: `${error.code}: ${error.variable}`,
          };
        }
      },
    );

    app.post(
      "/templates/versions/:id/test",
      {
        schema: {
          tags,
          summary: "Send a test of this version to myself (by email, with example values)",
          params: idParamsSchema,
          response: { 200: okSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "templates.manage");
        await db.withMember(m, async (tx) => {
          const v = found(await tx.templateVersion.findUnique({ where: { id: req.params.id } }));
          const t = found(await tx.messageTemplate.findUnique({ where: { id: v.templateId } }));
          const org = await tx.organization.findUniqueOrThrow({ where: { id: m.orgId } });
          const variables = (v.variables as unknown as TemplateVariable[]) ?? [];
          const locale = isSupportedLocale(v.locale) ? v.locale : "en";
          const values = sampleValues(variables, { company: org.name, name: m.auth.user.name });
          let text: string;
          let subject: string;
          try {
            text = renderText(v.body, values, variables, locale);
            subject = `[TEST ${v.channel}] ${v.subject ? renderText(v.subject, values, variables, locale) : t.name}`;
          } catch {
            throw new AppError(ErrorCode.TEMPLATE_INVALID);
          }
          const built = emailFromText({ subject, text, locale, companyName: org.name });
          await sendNotification(tx, {
            organizationId: m.orgId,
            recipient: { type: "USER", userId: m.userId },
            purpose: "SERVICE",
            content: { locale, ...built },
            contentKey: `test:${t.key}`,
            idempotencyKey: `template-test:${v.id}:${m.userId}:${Date.now()}`,
            createdByUserId: m.userId,
          });
        });
        return { ok: true as const };
      },
    );
  };
