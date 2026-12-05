import { type Db, processImportJob } from "@eigen/db";
import type { EventHandler } from "./types.ts";

/**
 * Runs a confirmed CSV import in batches. Idempotent: a finished job is skipped, and an
 * interrupted one continues from the last saved batch (progress is saved with each batch).
 */
export function importConfirmedHandler(db: Db): EventHandler<"import.confirmed"> {
  return {
    name: "crm.import-run",
    eventType: "import.confirmed",
    async handle({ event, payload, logger }) {
      const ran = await processImportJob(db, event.organizationId!, payload.importJobId);
      logger.info({ importJobId: payload.importJobId, ran }, "import job processed");
    },
  };
}
