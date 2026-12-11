/**
 * The app is served under a base path (e.g. "/app/" on the live site). An address outside it,
 * such as "/platform" typed by hand, would match no route and show an empty page; this gives
 * the same address under the base path instead ("/app/platform"), or null when no move is needed.
 */
export function addressUnderBase(base: string, pathname: string, rest = ""): string | null {
  const prefix = base.replace(/\/$/, "");
  if (!prefix) return null;
  if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return null;
  return `${prefix}${pathname.startsWith("/") ? pathname : `/${pathname}`}${rest}`;
}
