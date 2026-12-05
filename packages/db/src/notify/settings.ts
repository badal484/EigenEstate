import type { TenantTx } from "../client.ts";

export interface HubSettings {
  allowUrgentInQuietHours: boolean;
  retentionDays: number;
  fallbackEnabled: boolean;
  devClockOffsetMinutes: number;
}

export const DEFAULT_HUB_SETTINGS: HubSettings = {
  allowUrgentInQuietHours: false,
  retentionDays: 180,
  fallbackEnabled: true,
  devClockOffsetMinutes: 0,
};

/** The company's messaging settings (defaults until the company saves its own). */
export async function hubSettings(tx: TenantTx): Promise<HubSettings> {
  const row = await tx.messagingSettings.findFirst();
  if (!row) return DEFAULT_HUB_SETTINGS;
  return {
    allowUrgentInQuietHours: row.allowUrgentInQuietHours,
    retentionDays: row.retentionDays,
    fallbackEnabled: row.fallbackEnabled,
    devClockOffsetMinutes: row.devClockOffsetMinutes,
  };
}

/** The development clock (message simulator) is never used in production. */
export const devClockAllowed = () => process.env.NODE_ENV !== "production";

/**
 * "Now" for a company's messages. In development the simulator can move a company's clock
 * forward to see reminders and scheduled messages go out; production always uses real time.
 */
export function companyNow(settings: HubSettings, base: Date = new Date()): Date {
  if (!devClockAllowed() || !settings.devClockOffsetMinutes) return base;
  return new Date(base.getTime() + settings.devClockOffsetMinutes * 60_000);
}

export async function companyNowFor(tx: TenantTx, base: Date = new Date()): Promise<Date> {
  return companyNow(await hubSettings(tx), base);
}
