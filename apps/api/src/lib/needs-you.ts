import type { HealthCheck } from "./system-health.ts";

/** One line of the staff "Needs you" list, most urgent first. Words come from the web app. */
export interface NeedsYouItem {
  kind: string;
  severity: "urgent" | "today" | "info";
  organizationId?: string;
  companyName?: string;
  count?: number;
  amountPaise?: string;
}

export interface NeedsYouCompany {
  organizationId: string;
  name: string;
  billingStatus: string | null;
  walletPaise: bigint;
  unpaidPaise: bigint;
  calls30d: number;
}

const ORDER = { urgent: 0, today: 1, info: 2 } as const;

export function planNeedsYou(f: {
  checks: HealthCheck[];
  ticketsWaiting: number;
  lowBalancePaise: bigint;
  companies: NeedsYouCompany[];
}): NeedsYouItem[] {
  const out: NeedsYouItem[] = [];
  for (const c of f.checks) {
    if (c.key === "invoiceDetails") {
      if (c.status !== "ok") out.push({ kind: "invoiceDetails", severity: "urgent" });
    } else if (c.status === "bad") out.push({ kind: `health.${c.key}`, severity: "urgent" });
    else if (c.status === "warn") out.push({ kind: `health.${c.key}`, severity: "today" });
  }
  if (f.ticketsWaiting > 0) {
    out.push({ kind: "ticketsWaiting", severity: "today", count: f.ticketsWaiting });
  }
  for (const co of f.companies) {
    const who = { organizationId: co.organizationId, companyName: co.name };
    if (co.billingStatus === "PAST_DUE" || co.billingStatus === "RESTRICTED") {
      out.push({ kind: "unpaid", severity: "today", ...who, amountPaise: String(co.unpaidPaise) });
    } else if (co.billingStatus === "AWAITING_PAYMENT") {
      out.push({ kind: "awaitingPayment", severity: "info", ...who });
    } else if (
      (co.billingStatus === "ACTIVE" || co.billingStatus === "TRIALING") &&
      co.calls30d > 0 &&
      co.walletPaise < f.lowBalancePaise
    ) {
      out.push({
        kind: "lowWallet",
        severity: "today",
        ...who,
        amountPaise: String(co.walletPaise),
      });
    }
  }
  return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}
