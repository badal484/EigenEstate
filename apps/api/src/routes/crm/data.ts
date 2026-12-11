import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { checkImportMapping, emitEvent, runImportRows, type TenantTx } from "@eigen/db";
import type { Prisma } from "@prisma/client";
import {
  AppError,
  calendarDateToDb,
  crmHomeSchema,
  ErrorCode,
  exportQuerySchema,
  hasPermission,
  IMPORT_FIELDS,
  IMPORT_KINDS,
  idParamsSchema,
  importConfirmBodySchema,
  importJobSchema,
  importPreviewSchema,
  normalizePhone,
  parseCsvWithHeaders,
  searchQuerySchema,
  searchResultSchema,
  suggestMapping,
  todayIn,
  toCsv,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { dateOut, found, tags } from "./common.ts";
import { contactSearchWhere } from "./contacts.ts";
import { unitLabel } from "./properties.ts";

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 20_000;

type JobRow = Prisma.ImportJobGetPayload<object>;
const jobView = (j: JobRow) => ({
  id: j.id,
  kind: j.kind,
  status: j.status,
  fileName: j.fileName,
  mapping: (j.mapping ?? {}) as Record<string, string>,
  duplicateMode: j.duplicateMode,
  projectId: j.projectId,
  audienceId: j.audienceId,
  totalRows: j.totalRows,
  processedRows: j.processedRows,
  createdCount: j.createdCount,
  updatedCount: j.updatedCount,
  skippedCount: j.skippedCount,
  failedCount: j.failedCount,
  errors: (j.errors ?? []) as Array<{ row: number; error: string; field?: string }>,
  createdAt: j.createdAt.toISOString(),
});

/** "+919000012345" -> "+91******2345" for exports without the full-number permission. */
export function maskPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  return e164.length <= 7
    ? "*".repeat(e164.length)
    : `${e164.slice(0, 3)}${"*".repeat(e164.length - 7)}${e164.slice(-4)}`;
}

const importPermission = (kind: (typeof IMPORT_KINDS)[number]) =>
  kind === "UNITS" ? ("properties.edit" as const) : ("crm.import" as const);

export const dataRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = ctx;

    // ---------------------------------------------------------------- import

    app.post(
      "/crm/imports",
      {
        schema: {
          tags,
          summary: "Upload a CSV file for import (nothing is saved until you confirm)",
          consumes: ["multipart/form-data"],
          querystring: z.object({
            kind: z.enum(IMPORT_KINDS),
            projectId: z.uuid().optional(),
            /** Contacts and enquiries only: also add every imported or matched contact to
             * this campaign list audience (needs audiences.manage). */
            audienceId: z.uuid().optional(),
          }),
          response: { 201: importPreviewSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, importPermission(req.query.kind));
        if (req.query.kind === "UNITS" && !req.query.projectId) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: [{ path: "projectId", message: "REQUIRED" }],
          });
        }
        if (req.query.audienceId) {
          if (req.query.kind === "UNITS") {
            throw new AppError(ErrorCode.VALIDATION_FAILED, {
              details: [{ path: "audienceId", message: "NOT_ALLOWED" }],
            });
          }
          requireMember(req, "audiences.manage");
        }
        const file = await req.file({ limits: { fileSize: IMPORT_MAX_BYTES, files: 1 } });
        if (!file) throw new AppError(ErrorCode.VALIDATION_FAILED);
        const buf = await file.toBuffer();
        if (file.file.truncated) throw new AppError(ErrorCode.PAYLOAD_TOO_LARGE);
        const text = buf.toString("utf8");
        const { headers, rows } = parseCsvWithHeaders(text);
        if (!headers.length || !rows.length) {
          throw new AppError(ErrorCode.IMPORT_INVALID, { details: { problem: "EMPTY" } });
        }
        if (rows.length > IMPORT_MAX_ROWS) {
          throw new AppError(ErrorCode.IMPORT_INVALID, {
            details: { problem: "TOO_MANY_ROWS", max: IMPORT_MAX_ROWS },
          });
        }
        if (new Set(headers).size !== headers.length) {
          throw new AppError(ErrorCode.IMPORT_INVALID, {
            details: { problem: "DUPLICATE_COLUMNS" },
          });
        }
        const suggested = suggestMapping(req.query.kind, headers);
        const job = await db.withMember(m, async (tx) => {
          if (req.query.projectId)
            found(await tx.project.findUnique({ where: { id: req.query.projectId } }));
          if (req.query.audienceId) {
            const audience = found(
              await tx.audience.findUnique({ where: { id: req.query.audienceId } }),
            );
            if (audience.kind !== "LIST") throw new AppError(ErrorCode.CONFLICT);
          }
          const created = await tx.importJob.create({
            data: {
              organizationId: m.orgId,
              userId: m.userId,
              kind: req.query.kind,
              fileName: file.filename.slice(0, 200) || "import.csv",
              content: text,
              mapping: suggested,
              projectId: req.query.projectId ?? null,
              audienceId: req.query.audienceId ?? null,
              totalRows: rows.length,
            },
          });
          if (req.query.audienceId) {
            await tx.audience.update({
              where: { id: req.query.audienceId },
              data: { importJobId: created.id },
            });
          }
          return created;
        });
        return reply.status(201).send({
          job: jobView(job),
          headers,
          sampleRows: rows.slice(0, 10).map((r) => headers.map((h) => r[h] ?? "")),
          fields: [...IMPORT_FIELDS[req.query.kind]],
          suggestedMapping: suggested,
        });
      },
    );

    const loadJob = async (tx: TenantTx, id: string) =>
      found(await tx.importJob.findUnique({ where: { id } }));

    app.post(
      "/crm/imports/:id/confirm",
      {
        schema: {
          tags,
          summary:
            "Check every row (dryRun) or start the import in the background with this column mapping",
          params: idParamsSchema,
          body: importConfirmBodySchema,
          response: { 200: importJobSchema },
        },
      },
      async (req) => {
        const m = requireMember(req);
        const b = req.body;
        return db.withMember(m, async (tx) => {
          const job = await loadJob(tx, req.params.id);
          requireMember(req, importPermission(job.kind));
          if (job.userId !== m.userId) throw new AppError(ErrorCode.NOT_FOUND);
          if (job.status !== "PREVIEW") throw new AppError(ErrorCode.CONFLICT);
          const { headers, rows } = parseCsvWithHeaders(job.content ?? "");
          const problems = checkImportMapping(job.kind, b.mapping, headers, b.consentEvidence);
          if (problems.length)
            throw new AppError(ErrorCode.IMPORT_INVALID, { details: { problems } });
          if (b.dryRun) {
            const r = await runImportRows(
              tx,
              m.orgId,
              rows,
              2,
              {
                kind: job.kind,
                mapping: b.mapping,
                duplicateMode: b.duplicateMode,
                consentEvidence: b.consentEvidence,
                projectId: job.projectId,
                dryRun: true,
                actor: actorOf(m.auth),
                userId: m.userId,
                canAssign: hasPermission(m.role, "crm.assign"),
                canCreateProjects: hasPermission(m.role, "properties.edit"),
              },
              new Set(),
            );
            const after = await tx.importJob.update({
              where: { id: job.id },
              data: {
                mapping: b.mapping,
                duplicateMode: b.duplicateMode,
                consentEvidence: b.consentEvidence,
                createdCount: r.created,
                updatedCount: r.updated,
                skippedCount: r.skipped,
                failedCount: r.errors.length,
                errors: r.errors.slice(0, 1000) as unknown as Prisma.InputJsonValue,
              },
            });
            return jobView(after);
          }
          const after = await tx.importJob.update({
            where: { id: job.id },
            data: {
              status: "QUEUED",
              mapping: b.mapping,
              duplicateMode: b.duplicateMode,
              consentEvidence: b.consentEvidence,
              processedRows: 0,
              createdCount: 0,
              updatedCount: 0,
              skippedCount: 0,
              failedCount: 0,
              errors: [],
            },
          });
          await emitEvent(tx, {
            type: "import.confirmed",
            organizationId: m.orgId,
            payload: { importJobId: job.id, kind: job.kind },
            actor: actorOf(m.auth),
          });
          return jobView(after);
        });
      },
    );

    app.get(
      "/crm/imports",
      {
        schema: { tags, summary: "My recent imports", response: { 200: z.array(importJobSchema) } },
      },
      async (req) => {
        const m = requireMember(req, "crm.import");
        const rows = await db.withMember(m, (tx) =>
          tx.importJob.findMany({ orderBy: { createdAt: "desc" }, take: 50 }),
        );
        return rows.map(jobView);
      },
    );

    app.get(
      "/crm/imports/:id",
      {
        schema: {
          tags,
          summary: "Import progress and results",
          params: idParamsSchema,
          response: { 200: importJobSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.import");
        return jobView(await db.withMember(m, (tx) => loadJob(tx, req.params.id)));
      },
    );

    app.get(
      "/crm/imports/:id/errors.csv",
      {
        schema: {
          tags,
          summary: "Error report of an import (row number, field, problem)",
          params: idParamsSchema,
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.import");
        const job = await db.withMember(m, (tx) => loadJob(tx, req.params.id));
        const errors = (job.errors ?? []) as Array<{ row: number; error: string; field?: string }>;
        return reply
          .header("content-type", "text/csv; charset=utf-8")
          .header(
            "content-disposition",
            `attachment; filename="import-errors-${job.id.slice(0, 8)}.csv"`,
          )
          .send(
            toCsv(
              ["row", "field", "problem"],
              errors.map((e) => [e.row, e.field ?? "", e.error]),
            ),
          );
      },
    );

    // ---------------------------------------------------------------- export

    app.get(
      "/crm/export",
      {
        schema: {
          tags,
          summary:
            "Download contacts, enquiries or deals I can see as CSV (phones masked without crm.export.full; audited)",
          querystring: exportQuerySchema,
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "crm.export");
        const full = hasPermission(m.role, "crm.export.full");
        const phone = (e164: string | null | undefined) => (full ? (e164 ?? "") : maskPhone(e164));
        const { entity } = req.query;
        const csv = await db.withMember(m, async (tx) => {
          let headers: string[] = [];
          let rows: unknown[][] = [];
          if (entity === "CONTACTS") {
            const list = await tx.contact.findMany({
              where: { mergedIntoId: null },
              include: {
                phones: { orderBy: { isPrimary: "desc" } },
                emails: { orderBy: { isPrimary: "desc" } },
              },
              orderBy: { createdAt: "asc" },
            });
            headers = [
              "id",
              "name",
              "phone",
              "email",
              "city",
              "language",
              "types",
              "tags",
              "source",
              "opted_out",
              "created_at",
            ];
            rows = list.map((c) => [
              c.id,
              c.name,
              phone(c.phones[0]?.e164),
              c.emails[0]?.email ?? "",
              c.city ?? "",
              c.preferredLocale,
              c.types.join(";"),
              c.tags.join(";"),
              c.source,
              c.optedOutAll ? "yes" : "no",
              c.createdAt.toISOString(),
            ]);
          } else if (entity === "ENQUIRIES") {
            const list = await tx.enquiry.findMany({
              include: { contact: { include: { phones: { orderBy: { isPrimary: "desc" } } } } },
              orderBy: { createdAt: "asc" },
            });
            headers = [
              "id",
              "contact",
              "phone",
              "purpose",
              "status",
              "source",
              "requirement_version",
              "created_at",
            ];
            rows = list.map((e) => [
              e.id,
              e.contact.name,
              phone(e.contact.phones[0]?.e164),
              e.purpose,
              e.status,
              e.source,
              e.requirementVersion,
              e.createdAt.toISOString(),
            ]);
          } else {
            const list = await tx.deal.findMany({
              include: { stage: true, unit: { include: { tower: true } } },
              orderBy: { createdAt: "asc" },
            });
            headers = [
              "id",
              "title",
              "stage",
              "stage_type",
              "unit",
              "value_paise",
              "expected_close",
              "created_at",
            ];
            rows = list.map((d) => [
              d.id,
              d.title,
              d.stage.key ?? JSON.stringify(d.stage.name),
              d.stage.type,
              d.unit ? unitLabel(d.unit) : "",
              d.valueMinor?.toString() ?? "",
              dateOut(d.expectedCloseDate) ?? "",
              d.createdAt.toISOString(),
            ]);
          }
          await emitEvent(tx, {
            type: "export.created",
            organizationId: m.orgId,
            payload: { entity, rows: rows.length, fullPhones: full },
            actor: actorOf(m.auth),
          });
          return toCsv(headers, rows);
        });
        return reply
          .header("content-type", "text/csv; charset=utf-8")
          .header(
            "content-disposition",
            `attachment; filename="${entity.toLowerCase()}-${todayIn()}.csv"`,
          )
          .send(`\uFEFF${csv}`);
      },
    );

    // ---------------------------------------------------------------- search

    app.get(
      "/crm/search",
      {
        schema: {
          tags,
          summary:
            "Search contacts, deals, units and listings (name, any phone format, email, unit number)",
          querystring: searchQuerySchema,
          response: { 200: searchResultSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "crm.contacts.view");
        const q = req.query.q;
        const canSeeProperties = hasPermission(m.role, "properties.view");
        const canSeeDeals = hasPermission(m.role, "crm.deals.view");
        return db.withMember(m, async (tx) => {
          const contacts = await tx.contact.findMany({
            where: { mergedIntoId: null, ...contactSearchWhere(q) },
            include: { phones: { orderBy: { isPrimary: "desc" } } },
            take: 10,
          });
          const e164 = normalizePhone(q);
          const deals = canSeeDeals
            ? await tx.deal.findMany({
                where: {
                  OR: [
                    { title: { contains: q, mode: "insensitive" } },
                    { contacts: { some: { contact: contactSearchWhere(q) } } },
                  ],
                },
                take: 10,
              })
            : [];
          const units =
            canSeeProperties && !e164
              ? await tx.unit.findMany({
                  where: { unitNumber: { contains: q.replace(/^.*-/, ""), mode: "insensitive" } },
                  include: { tower: true },
                  take: 10,
                })
              : [];
          const listings =
            canSeeProperties && !e164
              ? await tx.listing.findMany({
                  where: {
                    OR: [
                      { title: { contains: q, mode: "insensitive" } },
                      { locality: { contains: q, mode: "insensitive" } },
                    ],
                  },
                  take: 10,
                })
              : [];
          return {
            contacts: contacts.map((c) => ({
              id: c.id,
              name: c.name,
              primaryPhone: c.phones[0]?.e164 ?? null,
            })),
            deals: deals.map((d) => ({ id: d.id, title: d.title })),
            units: units.map((u) => ({
              id: u.id,
              label: unitLabel(u),
              projectId: u.projectId,
              status: u.status,
            })),
            listings: listings.map((l) => ({ id: l.id, title: l.title, city: l.city })),
          };
        });
      },
    );

    // ---------------------------------------------------------------- home page counts

    app.get(
      "/crm/home",
      {
        schema: {
          tags,
          summary: "Counts for the home page (within my record scope)",
          response: { 200: crmHomeSchema },
        },
      },
      async (req) => {
        const m = requireMember(req);
        const today = calendarDateToDb(todayIn());
        const startOfDay = new Date(`${todayIn()}T00:00:00+05:30`);
        const endOfDay = new Date(startOfDay.getTime() + 86_400_000);
        // Monday 00:00 India time of the current week, to the next Monday.
        const weekday = (new Date(`${todayIn()}T12:00:00Z`).getUTCDay() + 6) % 7;
        const weekStart = new Date(startOfDay.getTime() - weekday * 86_400_000);
        const weekEnd = new Date(weekStart.getTime() + 7 * 86_400_000);
        const monthStart = calendarDateToDb(
          todayIn().replace(/-\d{2}$/, "-01") as ReturnType<typeof todayIn>,
        );
        const props = hasPermission(m.role, "properties.view");
        const crm = hasPermission(m.role, "crm.contacts.view");
        const deals = hasPermission(m.role, "crm.deals.view");
        return db.withMember(m, async (tx) => {
          const zero = Promise.resolve(0);
          const [
            projects,
            units,
            availableUnits,
            contacts,
            openEnquiries,
            openDeals,
            tasksDueToday,
            visitsToday,
            activeHolds,
            bookingsThisMonth,
            newEnquiriesToday,
            visitsThisWeek,
            myOverdueTasks,
            stages,
            stageCounts,
            holdsExpiringSoon,
            unassignedEnquiries,
            recent,
          ] = await Promise.all([
            props ? tx.project.count() : zero,
            props ? tx.unit.count() : zero,
            props ? tx.unit.count({ where: { status: "AVAILABLE" } }) : zero,
            crm ? tx.contact.count({ where: { mergedIntoId: null } }) : zero,
            crm ? tx.enquiry.count({ where: { status: { in: ["NEW", "ACTIVE"] } } }) : zero,
            deals ? tx.deal.count({ where: { stage: { type: "OPEN" } } }) : zero,
            // Due today only: overdue tasks are counted separately, so the two never overlap.
            crm
              ? tx.crmTask.count({
                  where: { ownerUserId: m.userId, status: "OPEN", dueDate: today },
                })
              : zero,
            crm
              ? tx.siteVisit.count({
                  where: { status: "SCHEDULED", scheduledAt: { gte: startOfDay, lt: endOfDay } },
                })
              : zero,
            props ? tx.hold.count({ where: { status: "ACTIVE" } }) : zero,
            deals
              ? tx.booking.count({ where: { status: "ACTIVE", bookingDate: { gte: monthStart } } })
              : zero,
            crm
              ? tx.enquiry.count({ where: { createdAt: { gte: startOfDay, lt: endOfDay } } })
              : zero,
            crm
              ? tx.siteVisit.count({
                  where: { status: "SCHEDULED", scheduledAt: { gte: weekStart, lt: weekEnd } },
                })
              : zero,
            crm
              ? tx.crmTask.count({
                  where: { ownerUserId: m.userId, status: "OPEN", dueDate: { lt: today } },
                })
              : zero,
            deals
              ? tx.pipelineStage.findMany({
                  where: { isActive: true },
                  orderBy: { position: "asc" },
                })
              : Promise.resolve([]),
            deals
              ? tx.deal.groupBy({ by: ["stageId"], _count: { _all: true } })
              : Promise.resolve([]),
            props
              ? tx.hold.count({
                  where: {
                    status: "ACTIVE",
                    expiresAt: { gte: new Date(), lt: new Date(Date.now() + 86_400_000) },
                  },
                })
              : zero,
            crm && hasPermission(m.role, "crm.assign")
              ? tx.enquiry.count({
                  where: { status: { in: ["NEW", "ACTIVE"] }, ownerUserId: null },
                })
              : zero,
            crm
              ? tx.activity.findMany({ orderBy: { occurredAt: "desc" }, take: 6 })
              : Promise.resolve([]),
          ]);
          const contactIds = [
            ...new Set(recent.map((a) => a.contactId).filter((id): id is string => !!id)),
          ];
          const names = new Map(
            (contactIds.length
              ? await tx.contact.findMany({
                  where: { id: { in: contactIds } },
                  select: { id: true, name: true },
                })
              : []
            ).map((c) => [c.id, c.name]),
          );
          const countByStage = new Map(stageCounts.map((c) => [c.stageId, c._count._all]));
          return {
            projects,
            units,
            availableUnits,
            contacts,
            openEnquiries,
            openDeals,
            tasksDueToday,
            visitsToday,
            activeHolds,
            bookingsThisMonth,
            newEnquiriesToday,
            visitsThisWeek,
            myOverdueTasks,
            holdsExpiringSoon,
            unassignedEnquiries,
            recentActivity: recent.map((a) => ({
              id: a.id,
              type: a.type,
              occurredAt: a.occurredAt.toISOString(),
              contactId: a.contactId,
              contactName: a.contactId ? (names.get(a.contactId) ?? null) : null,
              dealId: a.dealId,
            })),
            dealsByStage: stages.map((st) => ({
              stageId: st.id,
              key: st.key,
              name: st.name as Record<string, string>,
              type: st.type,
              count: countByStage.get(st.id) ?? 0,
            })),
          };
        });
      },
    );
  };
