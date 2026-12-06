import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createOrganizationWithOwner, lookupUserIdByEmail } from "@eigen/db";
import { DEMO_LOGIN_EMAIL } from "../src/routes/auth.ts";
import { api, Browser, type IntApp, intApp } from "./int-helpers.ts";

let off: IntApp;
let on: IntApp;
beforeAll(async () => {
  off = await intApp();
  on = await intApp({ env: { ENABLE_DEMO_LOGIN: "true" } });
  // The seeded demo owner (pnpm db:seed); created here if this test database has none.
  if (!(await lookupUserIdByEmail(on.db, DEMO_LOGIN_EMAIL))) {
    await createOrganizationWithOwner(on.db, {
      name: "Asha Realty (Demo)",
      slug: `asha-realty-demo-${Date.now()}`,
      city: "Pune",
      owner: { email: DEMO_LOGIN_EMAIL, name: "Asha Demo Owner" },
    });
  }
});
afterAll(async () => {
  await off?.close();
  await on?.close();
});

describe("Try the demo (ENABLE_DEMO_LOGIN)", () => {
  it("does not exist when switched off (the default)", async () => {
    const b = new Browser(off.app);
    expect((await b.get(api("/auth/providers"))).json()).toMatchObject({ demo: false });
    expect((await b.post(api("/auth/demo-login"), {})).statusCode).toBe(404);
    expect((await b.get(api("/auth/session"))).statusCode).toBe(401);
  });

  it("signs in as the demo owner only, when switched on", async () => {
    const b = new Browser(on.app);
    expect((await b.get(api("/auth/providers"))).json()).toMatchObject({ demo: true });
    const res = await b.post(api("/auth/demo-login"), {});
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: "SIGNED_IN" });
    const session = (await b.get(api("/auth/session"))).json();
    expect(session.user.email).toBe(DEMO_LOGIN_EMAIL);
    expect(session.activeOrganization).not.toBeNull();
  });
});
