/**
 * A small in-process cache of each company's billing facts for the entitlements service.
 * Cleared at once in this process by every billing write, and by the worker's billing event
 * handlers; other processes see a change within the time to live.
 */
export const ENTITLEMENT_CACHE_TTL_MS = 30_000;

const store = new Map<string, { at: number; value: unknown }>();

export function cacheGet<T>(orgId: string, now = Date.now()): T | undefined {
  const hit = store.get(orgId);
  if (!hit || now - hit.at > ENTITLEMENT_CACHE_TTL_MS) return undefined;
  return hit.value as T;
}

export function cacheSet(orgId: string, value: unknown, now = Date.now()) {
  if (store.size > 5_000) store.clear();
  store.set(orgId, { at: now, value });
}

export function clearEntitlementCache(orgId?: string) {
  if (orgId) store.delete(orgId);
  else store.clear();
}
