import type { ReactNode } from "react";
import { type MessageSummary, SUPPORTED_LOCALES } from "@eigen/shared";
import { useEnumT } from "../crm/format.ts";
import { Badge, type Tone } from "../crm/ui.tsx";

export const STATUS_TONE: Record<string, Tone> = {
  SCHEDULED: "slate",
  QUEUED: "slate",
  SENDING: "blue",
  SENT: "blue",
  DELIVERED: "green",
  READ: "green",
  RECEIVED: "violet",
  FAILED: "red",
  BLOCKED: "red",
  SKIPPED: "amber",
  CANCELLED: "amber",
  // Template approval and connections.
  DRAFT: "slate",
  SUBMITTED: "amber",
  APPROVED: "green",
  REJECTED: "red",
  PAUSED: "amber",
  ACTIVE: "green",
  OPEN: "blue",
  PENDING: "amber",
  CLOSED: "slate",
};

/** A coloured status label in the person's language. */
export function StatusBadge({ group, value }: { group: string; value: string }) {
  const enumT = useEnumT();
  return <Badge tone={STATUS_TONE[value] ?? "slate"}>{enumT(group, value)}</Badge>;
}

/** Why a message was blocked, skipped or moved, one line per channel. */
export function Reasons({ reasons }: { reasons: MessageSummary["reasons"] }) {
  const enumT = useEnumT();
  if (!reasons.length) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm" data-testid="reasons">
      {reasons.map((r, i) => (
        <li key={i}>
          {r.channel ? <span className="font-medium">{enumT("channel", r.channel)}: </span> : null}
          {enumT("reason", r.reason)}
          {r.detail ? <span className="text-ink-muted"> ({r.detail})</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** A unique key per click, so a double click never sends twice. */
export const newIdempotencyKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** Message text shown as plain text (never as HTML), keeping line breaks. */
export function MessageText({ children }: { children: ReactNode }) {
  return <p className="text-sm break-words whitespace-pre-wrap">{children}</p>;
}

const PLACEHOLDER = /(\{\{\s*[A-Za-z0-9_.]+\s*\}\})/;

/**
 * Template text with each fill-in slot ({{name}}) shown as a small tag, so a slot reads as
 * "filled in when sent", not as broken text.
 */
export function TemplateText({ text }: { text: string }) {
  return (
    <>
      {text.split(PLACEHOLDER).map((part, i) =>
        i % 2 === 1 ? (
          <span
            key={i}
            data-placeholder
            className="rounded-sm bg-surface-300 px-1 font-mono text-xs text-ink-muted"
          >
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** A language shown in its own script (हिन्दी, मराठी...), as in the language switcher. */
export const localeName = (code: string | null | undefined) =>
  code ? (SUPPORTED_LOCALES.find((l) => l.code === code)?.nativeName ?? code) : "—";
