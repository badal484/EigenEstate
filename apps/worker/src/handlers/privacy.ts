import {
  buildCompanyExport,
  type Db,
  emitEvent,
  type EncryptionService,
  executeCompanyDeletion,
  type PrivacyStorage,
} from "@eigen/db";
import type { EmailSender } from "../email/sender.ts";
import { sendStaffAlertEmail } from "../notify/staff-alert.ts";
import type { EventHandler } from "./types.ts";

export interface PrivacyWorkerDeps {
  db: Db;
  encryption: EncryptionService;
  storage: PrivacyStorage;
  email?: EmailSender;
  appUrl?: string;
}

export function createPrivacyHandlers(
  deps: PrivacyWorkerDeps,
): Array<EventHandler<"privacy.request_created">> {
  return [
    {
      name: "privacy.process",
      eventType: "privacy.request_created",
      async handle(ctx) {
        if (!ctx.event.organizationId || ctx.payload.type !== "EXPORT") return;
        const orgId = ctx.event.organizationId;
        const requestId = ctx.payload.requestId;
        const expiresAt = new Date(Date.now() + 24 * 60 * 60_000);
        const key = `privacy-exports/${orgId}/${requestId}.zip.enc`;

        const result = await deps.db.withOrg(orgId, async (tx) => {
          const req = await tx.privacyRequest.findUnique({ where: { id: requestId } });
          if (!req || req.status === "COMPLETED" || req.status === "CANCELLED") return null;

          const built = await buildCompanyExport(tx, orgId, deps.encryption, deps.storage);
          await deps.storage.putObject(key, built.encryptedZip, "application/octet-stream");
          await tx.privacyRequest.update({
            where: { id: requestId },
            data: {
              status: "COMPLETED",
              exportStorageKey: key,
              exportExpiresAt: expiresAt,
              completedAt: new Date(),
            },
          });
          await emitEvent(tx, {
            type: "privacy.export_ready",
            organizationId: orgId,
            payload: { requestId, expiresAt: expiresAt.toISOString() },
            actor: { type: "SYSTEM", label: "privacy export worker" },
          });
          const user = await tx.user.findUnique({
            where: { id: req.requestedByUserId },
            select: { email: true },
          });
          return { email: user?.email ?? null };
        });

        if (result?.email && deps.email) {
          const url = `${deps.appUrl ?? "http://localhost:5173"}/settings/privacy`;
          await sendStaffAlertEmail(deps.email, {
            to: result.email,
            subject: "Your Eigen Estate company data export is ready",
            lines: [
              `Your encrypted company data export is ready to download until ${expiresAt.toISOString()}.`,
              `Download from: ${url}`,
            ],
            hint: "This link expires in 24 hours.",
          }).catch(() => {});
        }
      },
    },
  ];
}

/** Runs due company deletions whose 30-day grace period has elapsed. */
export async function runDueCompanyDeletions(deps: PrivacyWorkerDeps, now = new Date()) {
  const due = await deps.db.prisma.$queryRaw<
    Array<{ id: string; organization_id: string }>
  >`SELECT id, organization_id FROM privacy_requests
     WHERE type = 'DELETION' AND status = 'REQUESTED' AND scheduled_for IS NOT NULL AND scheduled_for <= ${now}`;

  let completed = 0;
  for (const row of due) {
    await deps.db.withOrg(row.organization_id, async (tx) => {
      const cert = await executeCompanyDeletion(tx, row.organization_id, deps.storage);
      await tx.privacyRequest.update({
        where: { id: row.id },
        data: {
          status: "COMPLETED",
          deletionCertificate: cert,
          completedAt: now,
        },
      });
      await emitEvent(tx, {
        type: "privacy.deletion_completed",
        organizationId: row.organization_id,
        payload: { requestId: row.id },
        actor: { type: "SYSTEM", label: "privacy deletion worker" },
      });
    });
    completed++;
  }
  return completed;
}
