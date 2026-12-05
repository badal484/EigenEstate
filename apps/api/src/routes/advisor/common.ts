import type { AdvisorEngine } from "@eigen/agent";
import type { Prisma } from "@prisma/client";
import type { AdvisorMessageView } from "@eigen/shared";

export const tags = ["advisor"];

type MessageRow = Prisma.AdvisorMessageGetPayload<object>;

/** A shared file link (signed) for crm files; uploads are not linked publicly. */
export function mediaOf(engine: AdvisorEngine, orgId: string, m: MessageRow) {
  if (!m.mediaKey) return null;
  const url = m.mediaKey.startsWith("crm-file:")
    ? engine.services.mediaLink({
        organizationId: orgId,
        fileId: m.mediaKey.slice("crm-file:".length),
      })
    : null;
  return { name: m.mediaName ?? "file", type: m.mediaType ?? "", url };
}

export function messageView(
  engine: AdvisorEngine,
  orgId: string,
  m: MessageRow,
): AdvisorMessageView {
  return {
    id: m.id,
    role: m.role,
    text: m.text,
    status: m.status,
    promptVersion: m.promptVersion,
    quickReplies: (m.quickReplies as string[]) ?? [],
    media: mediaOf(engine, orgId, m),
    feedback: (m.feedback as "UP" | "DOWN" | null) ?? null,
    feedbackNote: m.feedbackNote,
    turnId: m.turnId,
    createdAt: m.createdAt.toISOString(),
  };
}

/** The model actually in use, for screens (never a key). */
export function modelInfo(engine: AdvisorEngine) {
  return { model: engine.model.name, usingFakeModel: engine.model.name.startsWith("fake") };
}
