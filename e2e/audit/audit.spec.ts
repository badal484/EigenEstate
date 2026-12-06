/**
 * The app audit (`pnpm audit:app`): signs in as every role of a demo company (and a platform
 * admin), opens every screen the router has, and records what is broken. See README, "App audit".
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { chooseGoogleAccount, setUpTwoStep } from "../helpers.ts";
import { REPO_ROOT } from "../env.ts";
import { type Finding, pageChecks } from "./checks.ts";
import {
  type AuditRoute,
  englishText,
  readPermissionMatrix,
  readRoutes,
  readTranslationKeys,
  ROLES,
  type Role,
} from "./routes.ts";

const RAW_DIR = join(REPO_ROOT, "docs/qa/.raw");
const SHOT_DIR = join(REPO_ROOT, "docs/qa/shots");
const LABEL = process.env.AUDIT_LABEL || "latest";

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 820, height: 1180 },
  phone: { width: 390, height: 844 },
} as const;
type Viewport = keyof typeof VIEWPORTS;
type Theme = "light" | "dark";
type Who = Role | "PLATFORM";

interface Pass {
  who: Who;
  viewport: Viewport;
  theme: Theme;
  /** Accessibility scan, tabs and button clicks (slow): on the main passes only. */
  deep: boolean;
}

const FULL = process.env.AUDIT_FULL === "1";
const PASSES: Pass[] = [];
for (const who of [...ROLES, "PLATFORM" as const]) {
  for (const viewport of Object.keys(VIEWPORTS) as Viewport[]) {
    for (const theme of ["light", "dark"] as Theme[]) {
      const main = viewport === "desktop" && theme === "light";
      // Every role on desktop; the owner and platform admin on every size and theme.
      const wanted = FULL || main || who === "OWNER" || (who === "PLATFORM" && theme === "light");
      if (wanted)
        PASSES.push({
          who,
          viewport,
          theme,
          deep: main || (viewport === "phone" && theme === "light"),
        });
    }
  }
}

const routes = readRoutes();
const matrix = readPermissionMatrix();
const keys = readTranslationKeys();
const NO_PERMISSION = englishText("errors.noPermission");
const DEMO_SLUG = "asha-realty";
const emailFor = (who: Who, viewport: Viewport) =>
  who === "PLATFORM"
    ? `platform-${viewport}@eigenestate.example.com`
    : who === "OWNER"
      ? `owner@${DEMO_SLUG}.example.com`
      : `${{ ADMIN: "admin", MANAGER: "manager", AGENT: "agent", CHANNEL_PARTNER: "partner", VIEWER: "viewer" }[who]}@${DEMO_SLUG}.example.com`;

/** Buttons the audit never presses (they change or send things for real). */
const DANGEROUS =
  /delete|remove|cancel|stop|revoke|deactivate|log ?out|send|approve|accept|launch|pay|reject|disable|turn off|archive|merge|transfer|leave|close|reset|regenerate|end |book|confirm|submit|save|run|start|import|upload|call/i;

function allowedFor(who: Who, route: AuditRoute): boolean {
  if (route.platform) return who === "PLATFORM";
  if (who === "PLATFORM") return !route.company; // staff have no company in the demo
  if (!route.permission) return true;
  return matrix[who].has(route.permission);
}

async function signIn(page: Page, who: Who, viewport: Viewport) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await chooseGoogleAccount(page, { email: emailFor(who, viewport) });
  await page.waitForURL((u) => !/\/(login|fake-google)/.test(u.pathname), { timeout: 20_000 });
  if (who === "PLATFORM") {
    // Staff must turn on two-step login first.
    await setUpTwoStep(page);
  }
}

function patternOf(path: string): RegExp {
  return new RegExp(`^${path.replace(/:[A-Za-z]+/g, "[^/?#]+")}$`);
}

for (const pass of PASSES) {
  const name = `${pass.who.toLowerCase()} ${pass.viewport} ${pass.theme}`;
  test(name, async ({ browser }) => {
    test.setTimeout(45 * 60_000);
    const context: BrowserContext = await browser.newContext({
      viewport: VIEWPORTS[pass.viewport],
      colorScheme: pass.theme,
    });
    await context.addInitScript((theme) => localStorage.setItem("eigen.theme", theme), pass.theme);
    const page = await context.newPage();
    await signIn(page, pass.who, pass.viewport);

    // What happens while a screen is open.
    let events: Finding[] = [];
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") {
        const text = m.text();
        if (/Download the React DevTools|\[vite\]|React Router Future Flag/.test(text)) return;
        events.push({ category: "console", detail: `${m.type()}: ${text.slice(0, 200)}` });
      }
    });
    page.on("pageerror", (e) =>
      events.push({ category: "crash", detail: `uncaught: ${e.message.slice(0, 200)}` }),
    );
    page.on("response", async (res) => {
      const url = new URL(res.url());
      if (!url.pathname.startsWith("/api/") || res.status() < 400) return;
      let code = "";
      try {
        code = ((await res.json()) as { error?: { code?: string } }).error?.code ?? "";
      } catch {
        // not JSON
      }
      events.push({
        category: "failed-request",
        detail: `${res.request().method()} ${url.pathname} → ${res.status()}${code ? ` ${code}` : ""}`,
      });
    });
    page.on("requestfailed", (req) => {
      const url = new URL(req.url());
      if (
        url.pathname.startsWith("/api/") &&
        !/aborted|cancel/i.test(req.failure()?.errorText ?? "")
      ) {
        events.push({
          category: "failed-request",
          detail: `${req.method()} ${url.pathname} → ${req.failure()?.errorText}`,
        });
      }
    });

    const links = new Set<string>();
    const results: Array<{
      route: string;
      url: string;
      findings: Finding[];
      shot?: string;
      allowed: boolean;
    }> = [];
    const mine = routes.filter(
      (r) =>
        (pass.who === "PLATFORM" ? r.platform || !r.company : !r.platform) &&
        !r.path.includes("fake-pay"),
    );
    const plain = mine.filter((r) => !r.path.includes(":"));
    const detail = mine.filter((r) => r.path.includes(":"));

    const visit = async (route: AuditRoute, url: string) => {
      events = [];
      const findings: Finding[] = [];
      const allowed = allowedFor(pass.who, route);
      await page.goto(url, { waitUntil: "domcontentloaded" }).catch((e) =>
        findings.push({
          category: "crash",
          detail: `could not open: ${String(e).slice(0, 120)}`,
        }),
      );
      await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
      // Stuck loading: a loading block still on screen after 5 more seconds.
      if (
        await page
          .getByTestId("loading")
          .first()
          .isVisible()
          .catch(() => false)
      ) {
        await page.waitForTimeout(5_000);
        if (
          await page
            .getByTestId("loading")
            .first()
            .isVisible()
            .catch(() => false)
        ) {
          findings.push({ category: "stuck-loading", detail: "still loading after 5 seconds" });
        }
      }
      const body = await page
        .locator("body")
        .innerText()
        .catch(() => "");
      const denied =
        (route.path !== "/platform/translations" && body.includes(NO_PERMISSION)) ||
        (new URL(page.url()).pathname !== new URL(url, "http://x").pathname &&
          !route.path.includes("new"));
      if (allowed && route.path !== "/platform/translations" && body.includes(NO_PERMISSION)) {
        findings.push({
          category: "permission",
          detail: "should see this screen but is told no permission",
        });
      }
      if (!allowed && !denied) {
        findings.push({
          category: "permission",
          detail: `can open a screen it should not (${route.permission ?? "platform"})`,
        });
      }
      const onScreen = await page
        .evaluate(pageChecks, { keys, phone: pass.viewport === "phone" })
        .catch((e) => [
          { category: "crash" as const, detail: `checks failed: ${String(e).slice(0, 100)}` },
        ]);
      findings.push(...onScreen);
      if (allowed) {
        if (
          await page
            .getByTestId("error-state")
            .first()
            .isVisible()
            .catch(() => false)
        ) {
          findings.push({
            category: "error-state",
            detail: (await page.getByTestId("error-state").first().innerText()).slice(0, 120),
          });
        }
        if (
          pass.who === "OWNER" &&
          !SHOWCASE.has(route.path) &&
          (await page
            .getByTestId("empty-state")
            .first()
            .isVisible()
            .catch(() => false))
        ) {
          findings.push({
            category: "empty-list",
            detail: (await page.getByTestId("empty-state").first().innerText()).slice(0, 120),
          });
        }
      }
      if (pass.deep && allowed) {
        const axe = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa"])
          .analyze()
          .catch(() => null);
        for (const v of axe?.violations ?? []) {
          if (v.impact === "serious" || v.impact === "critical") {
            findings.push({
              category: "accessibility",
              detail: `${v.id} (${v.impact}): ${v.nodes.length} element(s)`,
            });
          }
        }
        // Every tab of the screen.
        const tabs = page.getByRole("tab");
        const tabCount = await tabs.count().catch(() => 0);
        for (let i = 0; i < Math.min(tabCount, 12); i++) {
          const tab = tabs.nth(i);
          const label = (await tab.innerText({ timeout: 2_000 }).catch(() => "")).trim();
          await tab.click({ timeout: 2_000 }).catch(() => undefined);
          await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
          const more = await page
            .evaluate(pageChecks, { keys, phone: pass.viewport === "phone" })
            .catch(() => []);
          findings.push(...more.map((f) => ({ ...f, detail: `[tab ${label}] ${f.detail}` })));
        }
        if (pass.viewport === "desktop" && !SHOWCASE.has(route.path))
          findings.push(...(await deadButtons(page, url)));
      }
      for (const href of await page
        .$$eval("a[href^='/']", (as) => as.map((a) => a.getAttribute("href")!))
        .catch(() => [])) {
        links.add(href.split(/[?#]/)[0]!);
      }
      findings.push(...events);
      const unique = [...new Map(findings.map((f) => [`${f.category}|${f.detail}`, f])).values()];
      let shot: string | undefined;
      if (unique.some((f) => f.category !== "empty-list")) {
        mkdirSync(SHOT_DIR, { recursive: true });
        shot = `${LABEL}-${name.replace(/ /g, "-")}-${route.path.replace(/[/:]+/g, "_") || "home"}.jpg`;
        await page
          .screenshot({ path: join(SHOT_DIR, shot), type: "jpeg", quality: 55 })
          .catch(() => (shot = undefined));
      }
      results.push({ route: route.path, url, findings: unique, shot, allowed });
    };

    for (const route of plain) await visit(route, route.path);
    // Detail screens: open a record that a list linked to (two rounds: lists, then details).
    const pending = [...detail];
    for (let round = 0; round < 3 && pending.length; round++) {
      for (const route of [...pending]) {
        const re = patternOf(route.path);
        const url = [...links].find((l) => re.test(l));
        if (!url) continue;
        pending.splice(pending.indexOf(route), 1);
        await visit(route, url);
      }
    }
    for (const route of pending) {
      if (REACHED_BY_ACTION[route.path]) continue;
      if (allowedFor(pass.who, route) && pass.who === "OWNER") {
        results.push({
          route: route.path,
          url: "",
          allowed: true,
          findings: [
            {
              category: "empty-list",
              detail: "no record of this kind to open (nothing links to one)",
            },
          ],
        });
      }
    }

    mkdirSync(RAW_DIR, { recursive: true });
    writeFileSync(
      join(RAW_DIR, `${LABEL}--${name.replace(/ /g, "-")}.json`),
      JSON.stringify({ pass, results }, null, 2),
    );
    await context.close();
    expect(results.length).toBeGreaterThan(0);
  });
}

/**
 * The UI kit: sample parts shown for designers, whose example buttons do nothing and whose
 * empty list is the point. Layout, size, text and accessibility checks still run there.
 */
const SHOWCASE = new Set(["/dev/ui"]);

/**
 * Screens that only open after an action (never from a link), so this crawl cannot reach them.
 * Each is opened and checked by the journey named here instead (pnpm test:journeys).
 */
const REACHED_BY_ACTION: Record<string, string> = {
  "/billing/pay/:id": "9. Billing: top up the wallet and pay on the test payment page",
};

/**
 * Presses the screen's safe buttons one by one and checks each does something: goes somewhere,
 * asks the server, opens something or changes the page. Dangerous ones are never pressed.
 */
async function deadButtons(page: Page, url: string): Promise<Finding[]> {
  const out: Finding[] = [];
  const buttons = page.locator("main button:visible, main [role=button]:visible");
  const count = Math.min(await buttons.count().catch(() => 0), 10);
  const labels: string[] = [];
  for (let i = 0; i < count; i++) {
    const b = buttons.nth(i);
    const aria = await b.getAttribute("aria-label", { timeout: 1_500 }).catch(() => null);
    const text = aria ?? (await b.innerText({ timeout: 1_500 }).catch(() => ""));
    const label = text.trim();
    if (
      !label ||
      DANGEROUS.test(label) ||
      (await b.isDisabled({ timeout: 1_500 }).catch(() => true))
    )
      continue;
    const role = await b.getAttribute("role", { timeout: 1_500 }).catch(() => null);
    const type = await b.getAttribute("type", { timeout: 1_500 }).catch(() => null);
    if (role === "tab" || type === "submit") continue;
    // Already the chosen filter or view: pressing it again rightly changes nothing.
    const on = await b
      .evaluate((el) =>
        ["aria-pressed", "aria-selected", "aria-current"].some(
          (a) => el.getAttribute(a) === "true" || el.getAttribute(a) === "page",
        ),
      )
      .catch(() => false);
    if (on) continue;
    labels.push(label);
  }
  const targetPath = new URL(url, "http://x").pathname;
  // Each name once: a second "Edit" would press the first one again (already open, no change).
  for (const label of [...new Set(labels)].slice(0, 6)) {
    const before = {
      url: page.url(),
      // The whole page, not its length: swapping one "on" marker for another keeps the length.
      html: await page
        .locator("body")
        .innerHTML({ timeout: 2_000 })
        .catch(() => ""),
    };
    let requested = false;
    const onReq = (r: { url: () => string }) => {
      if (r.url().includes("/api/")) requested = true;
    };
    page.on("request", onReq);
    const b = page.locator("main").getByRole("button", { name: label, exact: true }).first();
    const clicked = await b
      .click({ timeout: 2_000 })
      .then(() => true)
      .catch(() => false);
    await page.waitForTimeout(400);
    page.off("request", onReq);
    if (!clicked) continue;
    const after = {
      url: page.url(),
      // The whole page, not its length: swapping one "on" marker for another keeps the length.
      html: await page
        .locator("body")
        .innerHTML({ timeout: 2_000 })
        .catch(() => ""),
    };
    const dialog = await page
      .locator("[role=dialog]:visible, [role=menu]:visible, [role=listbox]:visible")
      .count()
      .catch(() => 0);
    const expanded = await b.getAttribute("aria-expanded", { timeout: 1_500 }).catch(() => null);
    if (
      after.url === before.url &&
      !requested &&
      !dialog &&
      expanded === null &&
      after.html === before.html
    ) {
      out.push({ category: "dead-button", detail: `"${label.slice(0, 40)}" does nothing` });
    }
    await page.keyboard.press("Escape").catch(() => undefined);
    if (new URL(page.url()).pathname !== targetPath) {
      await page
        .goto(url, { waitUntil: "domcontentloaded", timeout: 10_000 })
        .catch(() => undefined);
      await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
    }
  }
  return out;
}
