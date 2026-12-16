import { describe, expect, it } from "vitest";
import { compareRoutes } from "../src/http/router.ts";
import { testApp } from "./helpers.ts";

/** The route Express will run for a path: the first match in the order routes are installed. */
function installedOrder(routes: Array<{ method: string; url: string }>) {
  return routes
    .map((r, i) => ({ r, i }))
    .sort((x, y) => compareRoutes(x.r.url, y.r.url) || x.i - y.i)
    .map((x) => x.r);
}

const isParam = (segment: string) => segment.startsWith(":");

describe("route order (a fixed path segment wins over a parameter, as in Fastify)", () => {
  it("sorts fixed segments first, segment by segment", () => {
    const sorted = installedOrder([
      { method: "GET", url: "/api/v1/documents/:id" },
      { method: "GET", url: "/api/v1/documents/settings" },
      { method: "GET", url: "/api/v1/:org/documents" },
    ]).map((r) => r.url);
    expect(sorted).toEqual([
      "/api/v1/documents/settings",
      "/api/v1/documents/:id",
      "/api/v1/:org/documents",
    ]);
  });

  it("every path two routes could both match goes to the one fixed first", async () => {
    const routes: Array<{ method: string; url: string }> = [];
    const { app } = await testApp({ onRoute: (r) => routes.push(r) });
    await app.close();
    const order = installedOrder(routes);
    const problems: string[] = [];
    for (const a of routes) {
      for (const b of routes) {
        if (a === b || a.method !== b.method) continue;
        const as = a.url.split("/");
        const bs = b.url.split("/");
        if (as.length !== bs.length) continue;
        // Both match a path only if their fixed segments agree.
        if (as.some((x, k) => !isParam(x) && !isParam(bs[k]!) && x !== bs[k])) continue;
        const first = as.findIndex((x, k) => isParam(x) !== isParam(bs[k]!));
        if (first === -1) continue;
        const expected = isParam(as[first]!) ? b : a;
        const chosen = order.find((r) => r === a || r === b);
        if (chosen !== expected) problems.push(`${a.method} ${a.url} vs ${b.url}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("GET /documents/settings is the settings route, not a document id", async () => {
    const { app } = await testApp();
    try {
      // Not signed in either way; a document id would first fail validation (not a UUID).
      const res = await app.inject({ url: "/api/v1/documents/settings" });
      expect(res.json().error.code).toBe("UNAUTHENTICATED");
    } finally {
      await app.close();
    }
  });
});
