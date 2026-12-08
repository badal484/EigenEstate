import { randomUUID } from "node:crypto";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { emitEvent, setUnitStatus, type TenantTx, unitPrice } from "@eigen/db";
import type { Prisma, PriceList, Unit } from "@prisma/client";
import {
  AppError,
  checkPaymentPlan,
  costSheetToJson,
  crmFileSchema,
  ErrorCode,
  FACINGS,
  type Facing,
  type Permission,
  idParamsSchema,
  isAllowedGoogleMapsUrl,
  listingBodySchema,
  listingSchema,
  MEDIA_KINDS,
  LOCALE_CODES,
  pagedSchema,
  pageQuerySchema,
  parseGoogleMapsCoords,
  paymentPlanBodySchema,
  paymentPlanSchema,
  priceListBodySchema,
  priceListSchema,
  priceOverrideBodySchema,
  projectBodySchema,
  projectSchema,
  towerBodySchema,
  towerSchema,
  unitBodySchema,
  unitPriceSchema,
  unitSchema,
  UNIT_STATUSES,
  UNIT_TYPES,
  unitStatusBodySchema,
} from "@eigen/shared";
import { actorOf, requireMember } from "../../lib/auth.ts";
import type { AppContext } from "../../lib/context.ts";
import { assertNoAadhaar, bigIn, bigOut, dateIn, dateOut, found, tags } from "./common.ts";

const MEDIA_MAX_BYTES = 20 * 1024 * 1024;
const MEDIA_TYPES = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);

type ProjectRow = Prisma.ProjectGetPayload<object>;

function projectView(p: ProjectRow, counts: Partial<Record<string, number>> = {}) {
  return {
    id: p.id,
    name: p.name,
    developerName: p.developerName,
    reraNumber: p.reraNumber,
    state: p.state,
    city: p.city,
    locality: p.locality,
    address: p.address,
    latitude: p.latitude === null ? null : Number(p.latitude),
    longitude: p.longitude === null ? null : Number(p.longitude),
    status: p.status,
    possessionDate: dateOut(p.possessionDate),
    amenities: p.amenities,
    description: (p.description ?? {}) as Record<string, string>,
    relationship: p.relationship,
    mandateStart: dateOut(p.mandateStart),
    mandateEnd: dateOut(p.mandateEnd),
    commissionTerms: p.commissionTerms,
    unitCounts: counts,
    createdAt: p.createdAt.toISOString(),
  };
}

function projectData(b: z.infer<typeof projectBodySchema>) {
  return {
    ...b,
    possessionDate: dateIn(b.possessionDate),
    mandateStart: dateIn(b.mandateStart),
    mandateEnd: dateIn(b.mandateEnd),
    description: b.description as Prisma.InputJsonValue,
  };
}

function checkProject(b: z.infer<typeof projectBodySchema>) {
  assertNoAadhaar({
    name: b.name,
    address: b.address,
    description: b.description,
    commissionTerms: b.commissionTerms,
  });
  if (b.relationship === "REPRESENTED" && !b.mandateStart) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, {
      details: [{ path: "mandateStart", message: "REQUIRED_FOR_REPRESENTED" }],
    });
  }
  if (b.mandateStart && b.mandateEnd && b.mandateEnd < b.mandateStart) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, {
      details: [{ path: "mandateEnd", message: "BEFORE_START" }],
    });
  }
}

export function unitView(u: Unit & { project: { name: string }; tower: { name: string } | null }) {
  return {
    id: u.id,
    projectId: u.projectId,
    projectName: u.project.name,
    towerId: u.towerId,
    towerName: u.tower?.name ?? null,
    unitNumber: u.unitNumber,
    floor: u.floor,
    unitType: u.unitType,
    carpetAreaHundredths: u.carpetAreaHundredths,
    facing: u.facing,
    parkingSlots: u.parkingSlots,
    status: u.status,
    priceOverrideMinor: bigOut(u.priceOverrideMinor),
    priceOverrideReason: u.priceOverrideReason,
    version: u.version,
  };
}
export const unitInclude = {
  project: { select: { name: true } },
  tower: { select: { name: true } },
} as const;

/** "A-101" for tower A, unit 101. A unit number that already starts with the tower name stays as it is. */
export function unitLabel(u: { unitNumber: string; tower?: { name: string } | null }) {
  if (!u.tower) return u.unitNumber;
  const prefix = u.tower.name.trim().toLowerCase();
  const number = u.unitNumber.trim().toLowerCase();
  if (number === prefix || number.startsWith(`${prefix}-`) || number.startsWith(`${prefix} `)) {
    return u.unitNumber;
  }
  return `${u.tower.name}-${u.unitNumber}`;
}

function priceListView(p: PriceList) {
  return {
    id: p.id,
    projectId: p.projectId,
    version: p.version,
    name: p.name,
    effectiveFrom: dateOut(p.effectiveFrom)!,
    baseRateMinorPerSqft: p.baseRateMinorPerSqft.toString(),
    floorRiseMinorPerSqftPerFloor: p.floorRiseMinorPerSqftPerFloor.toString(),
    floorRiseFromFloor: p.floorRiseFromFloor,
    plcMinorPerSqft: (p.plcMinorPerSqft ?? {}) as Partial<Record<Facing, string>>,
    parkingMinorEach: p.parkingMinorEach.toString(),
    otherCharges: (p.otherCharges ?? []) as Array<{ label: string; amountMinor: string }>,
    gstRateBps: p.gstRateBps,
    createdAt: p.createdAt.toISOString(),
  };
}

/** The price list in force on a date: the newest version whose effective date has come. */
export { currentPriceList } from "@eigen/db";

/** Cost sheet of a unit: the override if set, else the current price list. */
export async function unitCostSheet(tx: TenantTx, unit: Unit) {
  const price = await unitPrice(tx, unit);
  if (!price) throw new AppError(ErrorCode.PRICE_LIST_MISSING);
  return price;
}

type PlanRow = Prisma.PaymentPlanGetPayload<{ include: { milestones: true } }>;
export function paymentPlanView(p: PlanRow) {
  return {
    id: p.id,
    projectId: p.projectId,
    name: p.name,
    kind: p.kind,
    isActive: p.isActive,
    milestones: [...p.milestones]
      .sort((a, b) => a.position - b.position)
      .map((x) => ({
        id: x.id,
        position: x.position,
        name: (x.name ?? {}) as Record<string, string>,
        percentBps: x.percentBps,
        dueRule: x.dueRule,
        dueDays: x.dueDays,
        dueDate: dateOut(x.dueDate),
        stageName: x.stageName,
      })),
  };
}

type ListingRow = Prisma.ListingGetPayload<object>;
export function listingView(l: ListingRow) {
  return {
    id: l.id,
    kind: l.kind,
    title: l.title,
    ownerContactId: l.ownerContactId,
    agentUserId: l.agentUserId,
    address: l.address,
    locality: l.locality,
    city: l.city,
    unitType: l.unitType,
    carpetAreaHundredths: l.carpetAreaHundredths,
    askingPriceMinor: bigOut(l.askingPriceMinor),
    monthlyRentMinor: bigOut(l.monthlyRentMinor),
    depositMinor: bigOut(l.depositMinor),
    availableFrom: dateOut(l.availableFrom),
    furnishing: l.furnishing,
    status: l.status,
    mandateType: l.mandateType,
    mandateStart: dateOut(l.mandateStart),
    mandateEnd: dateOut(l.mandateEnd),
    createdAt: l.createdAt.toISOString(),
  };
}

function listingData(b: z.infer<typeof listingBodySchema>) {
  return {
    ...b,
    askingPriceMinor: bigIn(b.askingPriceMinor),
    monthlyRentMinor: bigIn(b.monthlyRentMinor),
    depositMinor: bigIn(b.depositMinor),
    availableFrom: dateIn(b.availableFrom),
    mandateStart: dateIn(b.mandateStart),
    mandateEnd: dateIn(b.mandateEnd),
  };
}

function checkListing(b: z.infer<typeof listingBodySchema>) {
  assertNoAadhaar({ title: b.title, address: b.address });
  if (b.kind === "RENT" && !b.monthlyRentMinor) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, {
      details: [{ path: "monthlyRentMinor", message: "REQUIRED" }],
    });
  }
  if (b.kind === "RESALE" && !b.askingPriceMinor) {
    throw new AppError(ErrorCode.VALIDATION_FAILED, {
      details: [{ path: "askingPriceMinor", message: "REQUIRED" }],
    });
  }
}

const unitListQuery = pageQuerySchema.extend({
  projectId: z.uuid().optional(),
  towerId: z.uuid().optional(),
  status: z.enum(UNIT_STATUSES).optional(),
  unitType: z.enum(UNIT_TYPES).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

export const propertyRoutes =
  (ctx: AppContext): FastifyPluginAsyncZod =>
  async (app) => {
    const { db, storage } = ctx;

    // ---------------------------------------------------------------- projects

    app.get(
      "/crm/projects",
      { schema: { tags, summary: "Projects", response: { 200: z.array(projectSchema) } } },
      async (req) => {
        const m = requireMember(req, "properties.view");
        return db.withMember(m, async (tx) => {
          const projects = await tx.project.findMany({ orderBy: { name: "asc" } });
          const counts = await tx.unit.groupBy({ by: ["projectId", "status"], _count: true });
          return projects.map((p) =>
            projectView(
              p,
              Object.fromEntries(
                counts.filter((c) => c.projectId === p.id).map((c) => [c.status, c._count]),
              ),
            ),
          );
        });
      },
    );

    app.post(
      "/crm/projects",
      {
        schema: {
          tags,
          summary: "Add a project",
          body: projectBodySchema,
          response: { 201: projectSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "properties.edit");
        checkProject(req.body);
        const p = await db.withMember(m, async (tx) => {
          const p = await tx.project.create({
            data: { ...projectData(req.body), organizationId: m.orgId },
          });
          await emitEvent(tx, {
            type: "project.created",
            organizationId: m.orgId,
            payload: { projectId: p.id },
            actor: actorOf(m.auth),
          });
          return p;
        });
        return reply.status(201).send(projectView(p));
      },
    );

    app.get(
      "/crm/projects/:id",
      {
        schema: {
          tags,
          summary: "A project",
          params: idParamsSchema,
          response: { 200: projectSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        return db.withMember(m, async (tx) => {
          const p = found(await tx.project.findUnique({ where: { id: req.params.id } }));
          const counts = await tx.unit.groupBy({
            by: ["status"],
            where: { projectId: p.id },
            _count: true,
          });
          return projectView(p, Object.fromEntries(counts.map((c) => [c.status, c._count])));
        });
      },
    );

    app.put(
      "/crm/projects/:id",
      {
        schema: {
          tags,
          summary: "Change a project",
          params: idParamsSchema,
          body: projectBodySchema,
          response: { 200: projectSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.edit");
        checkProject(req.body);
        const p = await db.withMember(m, async (tx) => {
          const before = found(await tx.project.findUnique({ where: { id: req.params.id } }));
          const after = await tx.project.update({
            where: { id: before.id },
            data: projectData(req.body),
          });
          const a = projectView(after) as Record<string, unknown>;
          const b = projectView(before) as Record<string, unknown>;
          await emitEvent(tx, {
            type: "project.updated",
            organizationId: m.orgId,
            payload: {
              projectId: before.id,
              changedFields: Object.keys(req.body).filter(
                (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]),
              ),
            },
            actor: actorOf(m.auth),
          });
          return after;
        });
        return projectView(p);
      },
    );

    // ---------------------------------------------------------------- towers

    app.get(
      "/crm/projects/:id/towers",
      {
        schema: {
          tags,
          summary: "Towers of a project",
          params: idParamsSchema,
          response: { 200: z.array(towerSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        return db.withMember(m, async (tx) => {
          found(await tx.project.findUnique({ where: { id: req.params.id } }));
          const towers = await tx.tower.findMany({
            where: { projectId: req.params.id },
            orderBy: { name: "asc" },
          });
          return towers.map(({ id, projectId, name, floors }) => ({ id, projectId, name, floors }));
        });
      },
    );

    app.post(
      "/crm/projects/:id/towers",
      {
        schema: {
          tags,
          summary: "Add a tower",
          params: idParamsSchema,
          body: towerBodySchema,
          response: { 201: towerSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "properties.edit");
        const t = await db.withMember(m, async (tx) => {
          found(await tx.project.findUnique({ where: { id: req.params.id } }));
          const t = await tx.tower.create({
            data: { ...req.body, projectId: req.params.id, organizationId: m.orgId },
          });
          await emitEvent(tx, {
            type: "tower.saved",
            organizationId: m.orgId,
            payload: { towerId: t.id, projectId: t.projectId },
            actor: actorOf(m.auth),
          });
          return t;
        });
        return reply
          .status(201)
          .send({ id: t.id, projectId: t.projectId, name: t.name, floors: t.floors });
      },
    );

    app.put(
      "/crm/towers/:id",
      {
        schema: {
          tags,
          summary: "Change a tower",
          params: idParamsSchema,
          body: towerBodySchema,
          response: { 200: towerSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.edit");
        const t = await db.withMember(m, async (tx) => {
          found(await tx.tower.findUnique({ where: { id: req.params.id } }));
          const t = await tx.tower.update({ where: { id: req.params.id }, data: req.body });
          await emitEvent(tx, {
            type: "tower.saved",
            organizationId: m.orgId,
            payload: { towerId: t.id, projectId: t.projectId },
            actor: actorOf(m.auth),
          });
          return t;
        });
        return { id: t.id, projectId: t.projectId, name: t.name, floors: t.floors };
      },
    );

    // ---------------------------------------------------------------- units

    app.get(
      "/crm/units",
      {
        schema: {
          tags,
          summary: "Units (filter by project, tower, status, type)",
          querystring: unitListQuery,
          response: { 200: pagedSchema(unitSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        const q = req.query;
        const where: Prisma.UnitWhereInput = {
          projectId: q.projectId,
          towerId: q.towerId,
          status: q.status,
          unitType: q.unitType,
        };
        return db.withMember(m, async (tx) => {
          const [rows, total] = await Promise.all([
            tx.unit.findMany({
              where,
              include: unitInclude,
              orderBy: [
                { projectId: "asc" },
                { towerId: "asc" },
                { floor: "asc" },
                { unitNumber: "asc" },
              ],
              take: q.limit,
              skip: q.offset,
            }),
            tx.unit.count({ where }),
          ]);
          return { items: rows.map(unitView), total };
        });
      },
    );

    app.post(
      "/crm/projects/:id/units",
      {
        schema: {
          tags,
          summary: "Add a unit",
          params: idParamsSchema,
          body: unitBodySchema,
          response: { 201: unitSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "properties.edit");
        const u = await db.withMember(m, async (tx) => {
          found(await tx.project.findUnique({ where: { id: req.params.id } }));
          if (req.body.towerId) {
            const tower = found(await tx.tower.findUnique({ where: { id: req.body.towerId } }));
            if (tower.projectId !== req.params.id) throw new AppError(ErrorCode.NOT_FOUND);
          }
          const u = await tx.unit.create({
            data: { ...req.body, projectId: req.params.id, organizationId: m.orgId },
            include: unitInclude,
          });
          await emitEvent(tx, {
            type: "unit.created",
            organizationId: m.orgId,
            payload: { unitId: u.id, projectId: u.projectId },
            actor: actorOf(m.auth),
          });
          return u;
        });
        return reply.status(201).send(unitView(u));
      },
    );

    app.get(
      "/crm/units/:id",
      {
        schema: { tags, summary: "A unit", params: idParamsSchema, response: { 200: unitSchema } },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        const u = await db.withMember(m, (tx) =>
          tx.unit.findUnique({ where: { id: req.params.id }, include: unitInclude }),
        );
        return unitView(found(u));
      },
    );

    app.put(
      "/crm/units/:id",
      {
        schema: {
          tags,
          summary: "Change a unit's details (not its status)",
          params: idParamsSchema,
          body: unitBodySchema.omit({ status: true }),
          response: { 200: unitSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.edit");
        const u = await db.withMember(m, async (tx) => {
          const before = found(await tx.unit.findUnique({ where: { id: req.params.id } }));
          if (req.body.towerId) {
            const tower = found(await tx.tower.findUnique({ where: { id: req.body.towerId } }));
            if (tower.projectId !== before.projectId) throw new AppError(ErrorCode.NOT_FOUND);
          }
          const after = await tx.unit.update({
            where: { id: before.id },
            data: req.body,
            include: unitInclude,
          });
          await emitEvent(tx, {
            type: "unit.updated",
            organizationId: m.orgId,
            payload: {
              unitId: before.id,
              changedFields: (Object.keys(req.body) as Array<keyof typeof req.body>).filter(
                (k) => before[k] !== after[k],
              ),
            },
            actor: actorOf(m.auth),
          });
          return after;
        });
        return unitView(u);
      },
    );

    app.post(
      "/crm/units/:id/status",
      {
        schema: {
          tags,
          summary:
            "Mark a unit available, not for sale or sold. Holds and bookings change status themselves.",
          params: idParamsSchema,
          body: unitStatusBodySchema,
          response: { 200: unitSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.edit");
        const u = await db.withMember(m, async (tx) => {
          const unit = found(await tx.unit.findUnique({ where: { id: req.params.id } }));
          if (unit.version !== req.body.version) throw new AppError(ErrorCode.VERSION_CONFLICT);
          const to = req.body.status;
          // SOLD only from BOOKED; AVAILABLE/NOT_FOR_SALE only when free (no hold, no booking).
          const from =
            to === "SOLD" ? (["BOOKED"] as const) : (["AVAILABLE", "NOT_FOR_SALE"] as const);
          await setUnitStatus(tx, m.orgId, unit.id, [...from], to, "MANUAL", actorOf(m.auth));
          return tx.unit.findUniqueOrThrow({ where: { id: unit.id }, include: unitInclude });
        });
        return unitView(u);
      },
    );

    app.get(
      "/crm/units/:id/price",
      {
        schema: {
          tags,
          summary: "The unit's cost sheet (current price list or override; GST separate)",
          params: idParamsSchema,
          response: { 200: unitPriceSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        return db.withMember(m, async (tx) => {
          const unit = found(await tx.unit.findUnique({ where: { id: req.params.id } }));
          const { list, overridden, sheet } = await unitCostSheet(tx, unit);
          return {
            unitId: unit.id,
            priceListId: list?.id ?? null,
            priceListVersion: list?.version ?? null,
            overridden,
            overrideReason: unit.priceOverrideReason,
            costSheet: costSheetToJson(sheet),
          };
        });
      },
    );

    app.put(
      "/crm/units/:id/price-override",
      {
        schema: {
          tags,
          summary: "Set or remove a typed price for a unit (before GST), with a reason (audited)",
          params: idParamsSchema,
          body: priceOverrideBodySchema,
          response: { 200: unitSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "prices.manage");
        assertNoAadhaar({ reason: req.body.reason });
        const u = await db.withMember(m, async (tx) => {
          const unit = found(await tx.unit.findUnique({ where: { id: req.params.id } }));
          const after = await tx.unit.update({
            where: { id: unit.id },
            data: {
              priceOverrideMinor: bigIn(req.body.priceMinor),
              priceOverrideReason: req.body.priceMinor === null ? null : req.body.reason,
            },
            include: unitInclude,
          });
          await tx.activity.create({
            data: {
              organizationId: m.orgId,
              type: "SYSTEM",
              body: req.body.reason,
              metadata: {
                action: "price_override",
                unitId: unit.id,
                fromMinor: bigOut(unit.priceOverrideMinor),
                toMinor: req.body.priceMinor,
              },
              actorUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "unit.price_overridden",
            organizationId: m.orgId,
            payload: { unitId: unit.id, priceMinor: req.body.priceMinor },
            actor: actorOf(m.auth),
          });
          return after;
        });
        return unitView(u);
      },
    );

    // ---------------------------------------------------------------- price lists

    app.get(
      "/crm/projects/:id/price-lists",
      {
        schema: {
          tags,
          summary: "Price list versions of a project (newest first)",
          params: idParamsSchema,
          response: { 200: z.array(priceListSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        return db.withMember(m, async (tx) => {
          found(await tx.project.findUnique({ where: { id: req.params.id } }));
          const lists = await tx.priceList.findMany({
            where: { projectId: req.params.id },
            orderBy: { version: "desc" },
          });
          return lists.map(priceListView);
        });
      },
    );

    app.post(
      "/crm/projects/:id/price-lists",
      {
        schema: {
          tags,
          summary: "Publish a new price list version (old versions are kept, never changed)",
          params: idParamsSchema,
          body: priceListBodySchema,
          response: { 201: priceListSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "prices.manage");
        const b = req.body;
        for (const k of Object.keys(b.plcMinorPerSqft)) {
          if (!(FACINGS as readonly string[]).includes(k))
            throw new AppError(ErrorCode.VALIDATION_FAILED);
        }
        const list = await db.withMember(m, async (tx) => {
          found(await tx.project.findUnique({ where: { id: req.params.id } }));
          // Lock the project's price lists so two publishes don't take the same version.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"price_list:" + req.params.id}))`;
          const last = await tx.priceList.findFirst({
            where: { projectId: req.params.id },
            orderBy: { version: "desc" },
          });
          const list = await tx.priceList.create({
            data: {
              organizationId: m.orgId,
              projectId: req.params.id,
              version: (last?.version ?? 0) + 1,
              name: b.name,
              effectiveFrom: dateIn(b.effectiveFrom)!,
              baseRateMinorPerSqft: BigInt(b.baseRateMinorPerSqft),
              floorRiseMinorPerSqftPerFloor: BigInt(b.floorRiseMinorPerSqftPerFloor),
              floorRiseFromFloor: b.floorRiseFromFloor,
              plcMinorPerSqft: b.plcMinorPerSqft as Prisma.InputJsonValue,
              parkingMinorEach: BigInt(b.parkingMinorEach),
              otherCharges: b.otherCharges as Prisma.InputJsonValue,
              gstRateBps: b.gstRateBps,
            },
          });
          await emitEvent(tx, {
            type: "price_list.created",
            organizationId: m.orgId,
            payload: { priceListId: list.id, projectId: list.projectId, version: list.version },
            actor: actorOf(m.auth),
          });
          return list;
        });
        return reply.status(201).send(priceListView(list));
      },
    );

    // ---------------------------------------------------------------- payment plans

    app.get(
      "/crm/projects/:id/payment-plans",
      {
        schema: {
          tags,
          summary: "Payment plan templates of a project",
          params: idParamsSchema,
          response: { 200: z.array(paymentPlanSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        return db.withMember(m, async (tx) => {
          found(await tx.project.findUnique({ where: { id: req.params.id } }));
          const plans = await tx.paymentPlan.findMany({
            where: { projectId: req.params.id },
            include: { milestones: true },
            orderBy: { name: "asc" },
          });
          return plans.map(paymentPlanView);
        });
      },
    );

    const savePlan = (
      m: ReturnType<typeof requireMember>,
      projectId: string | null,
      body: z.infer<typeof paymentPlanBodySchema>,
      planId?: string,
    ) => {
      const problems = checkPaymentPlan(
        body.milestones.map((x) => ({ ...x, dueDate: x.dueDate ?? null })),
      );
      if (problems.length)
        throw new AppError(ErrorCode.PAYMENT_PLAN_INVALID, { details: { problems } });
      return db.withMember(m, async (tx) => {
        let plan;
        if (planId) {
          found(await tx.paymentPlan.findUnique({ where: { id: planId } }));
          await tx.paymentPlanMilestone.deleteMany({ where: { paymentPlanId: planId } });
          plan = await tx.paymentPlan.update({
            where: { id: planId },
            data: { name: body.name, kind: body.kind, isActive: body.isActive },
          });
        } else {
          found(await tx.project.findUnique({ where: { id: projectId! } }));
          plan = await tx.paymentPlan.create({
            data: {
              organizationId: m.orgId,
              projectId: projectId!,
              name: body.name,
              kind: body.kind,
              isActive: body.isActive,
            },
          });
        }
        await tx.paymentPlanMilestone.createMany({
          data: body.milestones.map((x, i) => ({
            organizationId: m.orgId,
            paymentPlanId: plan.id,
            position: i,
            name: x.name as Prisma.InputJsonValue,
            percentBps: x.percentBps,
            dueRule: x.dueRule,
            dueDays: x.dueRule === "DAYS_AFTER_BOOKING" ? x.dueDays : null,
            dueDate: x.dueRule === "FIXED_DATE" ? dateIn(x.dueDate) : null,
            stageName: x.dueRule === "ON_CONSTRUCTION_STAGE" ? x.stageName : null,
          })),
        });
        await emitEvent(tx, {
          type: "payment_plan.saved",
          organizationId: m.orgId,
          payload: { paymentPlanId: plan.id, projectId: plan.projectId },
          actor: actorOf(m.auth),
        });
        return paymentPlanView(
          await tx.paymentPlan.findUniqueOrThrow({
            where: { id: plan.id },
            include: { milestones: true },
          }),
        );
      });
    };

    app.post(
      "/crm/projects/:id/payment-plans",
      {
        schema: {
          tags,
          summary: "Add a payment plan template (milestones must add up to exactly 100%)",
          params: idParamsSchema,
          body: paymentPlanBodySchema,
          response: { 201: paymentPlanSchema },
        },
      },
      async (req, reply) =>
        reply
          .status(201)
          .send(await savePlan(requireMember(req, "prices.manage"), req.params.id, req.body)),
    );

    app.put(
      "/crm/payment-plans/:id",
      {
        schema: {
          tags,
          summary: "Change a payment plan template (bookings keep their frozen copy)",
          params: idParamsSchema,
          body: paymentPlanBodySchema,
          response: { 200: paymentPlanSchema },
        },
      },
      async (req) => savePlan(requireMember(req, "prices.manage"), null, req.body, req.params.id),
    );

    // ---------------------------------------------------------------- media

    type MediaEntity = "projects" | "listings" | "partner-firms";
    const mediaParams = z.object({
      entity: z.enum(["projects", "listings", "partner-firms"]),
      id: z.uuid(),
    });
    const ENTITY_TYPES = {
      projects: "PROJECT",
      listings: "LISTING",
      "partner-firms": "PARTNER_FIRM",
    } as const;
    const entityType = (e: MediaEntity) => ENTITY_TYPES[e];
    const viewPermission = (e: MediaEntity): Permission =>
      e === "partner-firms" ? "partners.view" : "properties.view";
    const editPermission = (e: MediaEntity): Permission =>
      e === "partner-firms" ? "partners.manage" : "properties.edit";

    const assertMediaParent = async (tx: TenantTx, e: MediaEntity, id: string) => {
      if (e === "projects") found(await tx.project.findUnique({ where: { id } }));
      else if (e === "listings") found(await tx.listing.findUnique({ where: { id } }));
      else found(await tx.channelPartnerFirm.findUnique({ where: { id } }));
    };

    app.get(
      "/crm/:entity/:id/media",
      {
        schema: {
          tags,
          summary:
            "Files of a project, listing or partner firm (brochures, plans, photos, documents)",
          params: mediaParams,
          response: { 200: z.array(crmFileSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, viewPermission(req.params.entity));
        return db.withMember(m, async (tx) => {
          await assertMediaParent(tx, req.params.entity, req.params.id);
          const files = await tx.crmFile.findMany({
            where: { entityType: entityType(req.params.entity), entityId: req.params.id },
            orderBy: { createdAt: "asc" },
          });
          return files.map((f) => ({
            id: f.id,
            kind: f.kind,
            locale: f.locale,
            fileName: f.fileName,
            contentType: f.contentType,
            sizeBytes: f.sizeBytes,
            createdAt: f.createdAt.toISOString(),
          }));
        });
      },
    );

    app.post(
      "/crm/:entity/:id/media",
      {
        schema: {
          tags,
          summary: "Upload a brochure, floor plan or photo (PDF, PNG, JPEG, WebP; max 20 MB)",
          consumes: ["multipart/form-data"],
          params: mediaParams,
          querystring: z.object({
            kind: z.enum(MEDIA_KINDS).default("OTHER"),
            locale: z.enum(LOCALE_CODES).optional(),
          }),
          response: { 201: crmFileSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, editPermission(req.params.entity));
        await db.withMember(m, (tx) => assertMediaParent(tx, req.params.entity, req.params.id));
        const file = await req.file({ limits: { fileSize: MEDIA_MAX_BYTES, files: 1 } });
        if (!file) throw new AppError(ErrorCode.VALIDATION_FAILED);
        if (!MEDIA_TYPES.has(file.mimetype)) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: [{ path: "file", message: "TYPE" }],
          });
        }
        const body = await file.toBuffer();
        if (file.file.truncated) throw new AppError(ErrorCode.PAYLOAD_TOO_LARGE);
        const key = `organizations/${m.orgId}/crm/${req.params.entity}/${req.params.id}/${randomUUID()}`;
        try {
          await storage.putObject(key, body, file.mimetype);
        } catch (error) {
          req.log.warn({ err: error }, "media upload failed: storage unavailable");
          throw new AppError(ErrorCode.STORAGE_UNAVAILABLE);
        }
        const f = await db.withMember(m, async (tx) => {
          const f = await tx.crmFile.create({
            data: {
              organizationId: m.orgId,
              entityType: entityType(req.params.entity),
              entityId: req.params.id,
              kind: req.query.kind,
              locale: req.query.locale ?? null,
              fileName: file.filename.slice(0, 200) || "file",
              contentType: file.mimetype,
              sizeBytes: body.length,
              storageKey: key,
              uploadedByUserId: m.userId,
            },
          });
          await emitEvent(tx, {
            type: "media.uploaded",
            organizationId: m.orgId,
            payload: { fileId: f.id, entityType: f.entityType, entityId: f.entityId },
            actor: actorOf(m.auth),
          });
          return f;
        });
        return reply.status(201).send({
          id: f.id,
          kind: f.kind,
          locale: f.locale,
          fileName: f.fileName,
          contentType: f.contentType,
          sizeBytes: f.sizeBytes,
          createdAt: f.createdAt.toISOString(),
        });
      },
    );

    app.get(
      "/crm/media/:id",
      {
        schema: {
          tags,
          summary: "Download a project, listing or partner firm file",
          params: idParamsSchema,
        },
      },
      async (req, reply) => {
        const m = requireMember(req);
        const f = found(
          await db.withMember(m, (tx) => tx.crmFile.findUnique({ where: { id: req.params.id } })),
        );
        requireMember(
          req,
          viewPermission(f.entityType === "PARTNER_FIRM" ? "partner-firms" : "projects"),
        );
        const obj = await storage.getObject(f.storageKey);
        if (!obj) throw new AppError(ErrorCode.NOT_FOUND);
        return reply
          .header("content-type", f.contentType)
          .header("x-content-type-options", "nosniff")
          .header(
            "content-disposition",
            `attachment; filename="${f.fileName.replace(/[^\w.\- ]/g, "_")}"`,
          )
          .send(obj.body);
      },
    );

    // ---------------------------------------------------------------- listings

    app.get(
      "/crm/listings",
      {
        schema: {
          tags,
          summary: "Resale and rental listings",
          querystring: pageQuerySchema.extend({
            kind: z.enum(["RESALE", "RENT"]).optional(),
            status: z.enum(["ACTIVE", "UNDER_OFFER", "CLOSED", "WITHDRAWN"]).optional(),
          }),
          response: { 200: pagedSchema(listingSchema) },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        const where = { kind: req.query.kind, status: req.query.status };
        return db.withMember(m, async (tx) => {
          const [rows, total] = await Promise.all([
            tx.listing.findMany({
              where,
              orderBy: { createdAt: "desc" },
              take: req.query.limit,
              skip: req.query.offset,
            }),
            tx.listing.count({ where }),
          ]);
          return { items: rows.map(listingView), total };
        });
      },
    );

    const checkListingRefs = async (tx: TenantTx, b: z.infer<typeof listingBodySchema>) => {
      if (b.ownerContactId) found(await tx.contact.findUnique({ where: { id: b.ownerContactId } }));
      if (b.agentUserId) {
        found(
          await tx.membership.findFirst({ where: { userId: b.agentUserId, status: "ACTIVE" } }),
        );
      }
    };

    app.post(
      "/crm/listings",
      {
        schema: {
          tags,
          summary: "Add a listing",
          body: listingBodySchema,
          response: { 201: listingSchema },
        },
      },
      async (req, reply) => {
        const m = requireMember(req, "properties.edit");
        checkListing(req.body);
        const l = await db.withMember(m, async (tx) => {
          await checkListingRefs(tx, req.body);
          const l = await tx.listing.create({
            data: { ...listingData(req.body), organizationId: m.orgId },
          });
          await emitEvent(tx, {
            type: "listing.created",
            organizationId: m.orgId,
            payload: { listingId: l.id },
            actor: actorOf(m.auth),
          });
          return l;
        });
        return reply.status(201).send(listingView(l));
      },
    );

    app.get(
      "/crm/listings/:id",
      {
        schema: {
          tags,
          summary: "A listing",
          params: idParamsSchema,
          response: { 200: listingSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.view");
        const l = await db.withMember(m, (tx) =>
          tx.listing.findUnique({ where: { id: req.params.id } }),
        );
        return listingView(found(l));
      },
    );

    app.put(
      "/crm/listings/:id",
      {
        schema: {
          tags,
          summary: "Change a listing",
          params: idParamsSchema,
          body: listingBodySchema,
          response: { 200: listingSchema },
        },
      },
      async (req) => {
        const m = requireMember(req, "properties.edit");
        checkListing(req.body);
        const l = await db.withMember(m, async (tx) => {
          const before = found(await tx.listing.findUnique({ where: { id: req.params.id } }));
          await checkListingRefs(tx, req.body);
          const after = await tx.listing.update({
            where: { id: before.id },
            data: listingData(req.body),
          });
          const a = listingView(after) as Record<string, unknown>;
          const b = listingView(before) as Record<string, unknown>;
          await emitEvent(tx, {
            type: "listing.updated",
            organizationId: m.orgId,
            payload: {
              listingId: before.id,
              changedFields: Object.keys(req.body).filter(
                (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]),
              ),
            },
            actor: actorOf(m.auth),
          });
          return after;
        });
        return listingView(l);
      },
    );

    app.post(
      "/crm/maps/resolve",
      {
        schema: {
          tags,
          summary: "Extract latitude and longitude from a Google Maps link",
          body: z.object({ url: z.string().trim().min(1).max(2000) }),
          response: {
            200: z.object({
              latitude: z.number(),
              longitude: z.number(),
              resolvedUrl: z.string(),
            }),
          },
        },
      },
      async (req) => {
        requireMember(req, "properties.edit");
        const direct = parseGoogleMapsCoords(req.body.url);
        if (direct) return { ...direct, resolvedUrl: req.body.url };

        if (!isAllowedGoogleMapsUrl(req.body.url)) {
          throw new AppError(ErrorCode.VALIDATION_FAILED, {
            details: { url: "Enter a valid Google Maps link" },
          });
        }

        let current = req.body.url;
        for (let hop = 0; hop < 5; hop++) {
          if (!isAllowedGoogleMapsUrl(current)) break;
          const res = await fetch(current, {
            method: "GET",
            redirect: "manual",
            signal: AbortSignal.timeout(5000),
          });
          const location = res.headers.get("location");
          if (location) {
            const next = new URL(location, current).toString();
            const coords = parseGoogleMapsCoords(next);
            if (coords) return { ...coords, resolvedUrl: next };
            current = next;
            continue;
          }
          const finalCoords = parseGoogleMapsCoords(res.url || current);
          if (finalCoords) return { ...finalCoords, resolvedUrl: res.url || current };
          break;
        }
        throw new AppError(ErrorCode.VALIDATION_FAILED, {
          details: { url: "Could not extract coordinates from that Google Maps link" },
        });
      },
    );
  };
