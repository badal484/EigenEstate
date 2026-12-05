import {
  type AdvisorEngine,
  indexKnowledgeSource,
  type IndexDeps,
  pendingKnowledge,
  pendingTurns,
  queueWhatsAppTurn,
  refreshProjectKnowledge,
  runTurn,
  turnInput,
} from "@eigen/agent";
import type { Logger } from "@eigen/shared/node";
import type { EventHandler } from "./handlers/types.ts";

export interface AdvisorWorkerDeps {
  engine: AdvisorEngine;
  /** Reads knowledge files from storage (null when storage is not configured). */
  loadFile: IndexDeps["loadFile"] | null;
  logger: Logger;
}

const noFile: IndexDeps["loadFile"] = async () => {
  throw new Error("file storage is not configured");
};

/** Event handlers of the AI advisor (all idempotent). */
export function createAdvisorHandlers(deps: AdvisorWorkerDeps): EventHandler[] {
  const index = (orgId: string, sourceId: string) =>
    indexKnowledgeSource(deps.engine.db, orgId, sourceId, {
      embeddings: deps.engine.services.embeddings,
      loadFile: deps.loadFile ?? noFile,
    });
  const inbound: EventHandler<"message.received"> = {
    name: "advisor.inbound",
    eventType: "message.received",
    async handle({ tx, event, payload }) {
      if (payload.channel !== "WHATSAPP") return;
      await queueWhatsAppTurn(tx, {
        orgId: event.organizationId!,
        messageId: payload.messageId,
        conversationId: payload.conversationId,
        contactId: payload.contactId,
      });
    },
  };
  const knowledgeCreated: EventHandler<"knowledge.source_created"> = {
    name: "advisor.knowledge-index",
    eventType: "knowledge.source_created",
    async handle({ event, payload }) {
      await index(event.organizationId!, payload.sourceId);
    },
  };
  const knowledgeUpdated: EventHandler<"knowledge.source_updated"> = {
    name: "advisor.knowledge-index",
    eventType: "knowledge.source_updated",
    async handle({ event, payload }) {
      await index(event.organizationId!, payload.sourceId);
    },
  };
  const projectHandlers = (
    [
      "project.created",
      "project.updated",
      "unit.created",
      "units.imported",
      "unit.status_changed",
    ] as const
  ).map(
    (eventType): EventHandler =>
      ({
        name: "advisor.project-knowledge",
        eventType,
        async handle({ tx, event, payload }) {
          // Marks the project's automatic knowledge PENDING; the advisor tick re-indexes it.
          const p = payload as { projectId?: string; unitId?: string };
          const projectId =
            p.projectId ??
            (p.unitId ? (await tx.unit.findUnique({ where: { id: p.unitId } }))?.projectId : null);
          if (projectId) await refreshProjectKnowledge(tx, event.organizationId!, projectId);
        },
      }) as EventHandler,
  );
  return [inbound, knowledgeCreated, knowledgeUpdated, ...projectHandlers] as EventHandler[];
}

/**
 * One pass of the advisor worker: runs queued WhatsApp turns (each once; a crashed turn is
 * picked up again after 5 minutes) and indexes knowledge sources waiting to be indexed.
 */
export async function runAdvisorTick(
  deps: AdvisorWorkerDeps,
): Promise<{ turns: number; indexed: number }> {
  let turns = 0;
  for (const row of await pendingTurns(deps.engine.db, 10)) {
    const input = await turnInput(deps.engine.db, row.organization_id, row.turn_id);
    if (!input) continue;
    try {
      const result = await runTurn(deps.engine, input);
      turns += result.replayed ? 0 : 1;
    } catch (err) {
      deps.logger.error({ err, turnId: row.turn_id }, "advisor turn failed");
      await deps.engine.db.withOrg(row.organization_id, (tx) =>
        tx.advisorTurn.updateMany({
          where: { id: row.turn_id, status: "RUNNING" },
          data: { status: "FAILED", error: "ERROR" },
        }),
      );
    }
  }
  let indexed = 0;
  for (const row of await pendingKnowledge(deps.engine.db, 5)) {
    const outcome = await indexKnowledgeSource(deps.engine.db, row.organization_id, row.source_id, {
      embeddings: deps.engine.services.embeddings,
      loadFile: deps.loadFile ?? noFile,
    });
    if (outcome === "INDEXED") indexed += 1;
  }
  return { turns, indexed };
}
