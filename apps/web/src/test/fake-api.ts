import { vi } from "vitest";
import type { SessionResponse } from "@eigen/shared";

type Handler = (body: unknown, init: RequestInit) => { status: number; body?: unknown };

/**
 * A fake API for page tests: routes "METHOD /path" to handlers. Unknown routes return 404.
 * Returns the list of calls so tests can check what was sent.
 */
export function fakeApi(routes: Record<string, Handler | { status: number; body?: unknown }>) {
  const calls: Array<{ method: string; path: string; body: unknown; headers: Headers }> = [];
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method ?? "GET").toUpperCase();
    const path = url.replace(/^\/api\/v1/, "");
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    calls.push({ method, path, body, headers: new Headers(init.headers) });
    const route = routes[`${method} ${path.split("?")[0]}`];
    const result = typeof route === "function" ? route(body, init) : route;
    const res = result ?? {
      status: 404,
      body: { error: { code: "NOT_FOUND", message: "Not found", requestId: "t" } },
    };
    return new Response(res.body === undefined ? null : JSON.stringify(res.body), {
      status: res.status,
    });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

export const unauthenticated = {
  status: 401,
  body: {
    error: { code: "UNAUTHENTICATED", message: "Please sign in to continue.", requestId: "t" },
  },
};

export function sessionFor(
  overrides: {
    role?: SessionResponse["activeOrganization"] extends infer O
      ? O extends { role: infer R }
        ? R
        : never
      : never;
    permissions?: string[];
    org?: Partial<NonNullable<SessionResponse["activeOrganization"]>> | null;
    user?: Partial<SessionResponse["user"]>;
    twoStepPending?: boolean;
    twoStepSetupRequired?: boolean;
  } = {},
): SessionResponse {
  const orgId = "11111111-1111-4111-8111-111111111111";
  const org =
    overrides.org === null
      ? null
      : {
          id: orgId,
          name: "Asha Realty (Demo)",
          status: "ACTIVE" as const,
          role: overrides.role ?? "OWNER",
          permissions: (overrides.permissions ?? [
            "org.view",
            "org.edit",
            "onboarding.manage",
            "team.view",
            "team.invite",
            "team.manage",
            "settings.security.view",
            "audit.view",
            "privacy.view",
          ]) as NonNullable<SessionResponse["activeOrganization"]>["permissions"],
          onboardingStep: "DONE" as const,
          defaultLocale: "en" as const,
          hasLogo: false,
          supportAccessUntil: null,
          awaitingPayment: false,
          ...overrides.org,
        };
  return {
    user: {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Asha Owner",
      email: "owner@asha-realty.example.com",
      locale: "en",
      emailVerified: true,
      twoStepEnabled: false,
      isPlatformAdmin: false,
      ...overrides.user,
    },
    twoStepPending: overrides.twoStepPending ?? false,
    twoStepSetupRequired: overrides.twoStepSetupRequired ?? false,
    memberships: org
      ? [
          {
            membershipId: "33333333-3333-4333-8333-333333333333",
            organizationId: org.id,
            organizationName: org.name,
            organizationStatus: org.status,
            role: org.role,
            status: "ACTIVE",
          },
        ]
      : [],
    activeOrganization: org,
  };
}

export const organization = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Asha Realty (Demo)",
  slug: "asha-realty-demo",
  type: "BROKERAGE",
  city: "Pune",
  state: "MH",
  reraNumber: null,
  gstin: null,
  pan: null,
  status: "ACTIVE",
  defaultLocale: "en",
  languages: ["en"],
  onboardingStep: "DONE",
  hasLogo: false,
  checklist: [
    { key: "add_project", status: "COMING_SOON" },
    { key: "connect_whatsapp", status: "COMING_SOON" },
    { key: "setup_voice_advisor", status: "COMING_SOON" },
    { key: "upload_documents", status: "TODO" },
  ],
  createdAt: "2026-12-04T10:00:00.000Z",
};

export const healthy = {
  status: 200,
  body: { status: "ok", service: "eigen-api", version: "1.2.3", time: "2026-12-04T10:45:00.000Z" },
};
