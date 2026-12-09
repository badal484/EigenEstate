import { spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import {
  EMAIL_DIR,
  MAILPIT_URL,
  REPO_ROOT,
  serverEnv,
  TEST_MIGRATION_DATABASE_URL,
} from "./env.ts";

/** A fresh, clearly fictional person for each test. */
export function newPerson(label: string) {
  const id = randomUUID().slice(0, 8);
  return { name: `${label} Tester`, email: `${label.toLowerCase()}-${id}@example.com` };
}

interface Email {
  to: string;
  subject: string;
  text: string;
}

async function allEmails(): Promise<Email[]> {
  if (MAILPIT_URL) {
    const list = (await (await fetch(`${MAILPIT_URL}/api/v1/messages?limit=200`)).json()) as {
      messages: Array<{ ID: string; To: Array<{ Address: string }>; Subject: string }>;
    };
    return Promise.all(
      list.messages.map(async (m) => {
        const full = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${m.ID}`)).json()) as {
          Text: string;
        };
        return { to: m.To[0]?.Address ?? "", subject: m.Subject, text: full.Text };
      }),
    );
  }
  const files = await readdir(EMAIL_DIR).catch(() => [] as string[]);
  return Promise.all(
    files
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map(async (f) => JSON.parse(await readFile(join(EMAIL_DIR, f), "utf8")) as Email),
  );
}

/**
 * Waits for an email to `to` whose subject matches, and returns the link in it that
 * contains `pathPart` (e.g. "/verify-email#token="). Reads Mailpit or the email folder.
 */
export async function linkFromEmail(to: string, subject: RegExp, pathPart: string) {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const mails = (await allEmails()).filter((m) => m.to === to && subject.test(m.subject));
        const last = mails.at(-1);
        link = last?.text.match(/https?:\/\/\S+/g)?.find((u) => u.includes(pathPart));
        return link;
      },
      { message: `email to ${to} matching ${subject}`, timeout: 20_000 },
    )
    .toBeTruthy();
  return link!;
}

/** RFC 6238 code (SHA-1, 6 digits, 30 s), the same as an authenticator app shows. */
export function totp(base32Secret: string, offsetSteps = 0): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of base32Secret.replace(/[\s=]/g, "").toUpperCase()) {
    bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  }
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offsetSteps));
  const hmac = createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0xf;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return code.toString().padStart(6, "0");
}

/** On the FAKE Google page (GOOGLE_SIGNIN_PROVIDER=fake): choose the account to sign in as. */
export async function chooseGoogleAccount(page: Page, person: { name?: string; email: string }) {
  await expect(page.getByRole("heading", { name: "Test Google sign-in" })).toBeVisible();
  await page.getByLabel("Email address").fill(person.email);
  if (person.name) await page.getByLabel("Full name").fill(person.name);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Sign up with Google (the FAKE page in tests); lands on the company wizard. */
export async function signUp(page: Page, person: { name: string; email: string }) {
  await page.goto("/signup");
  await page.getByRole("checkbox", { name: /I accept the Terms of Service/ }).check();
  await page.getByRole("button", { name: "Sign up with Google" }).click();
  await chooseGoogleAccount(page, person);
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
}

export async function createCompany(page: Page, name: string) {
  await expect(page.getByRole("heading", { name: "Set up your company" })).toBeVisible();
  await page.getByLabel("Company name").fill(name);
  await page.getByLabel("City").fill("Pune");
  await page.getByRole("button", { name: "Create company" }).click();
  await expect(page.getByLabel("Main language")).toBeVisible();
  await page.getByRole("button", { name: "Save and continue" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page.getByRole("heading", { name: /^Welcome, / })).toBeVisible();
}

/** Sign up and create a company: the usual start of a flow. */
export async function ownerWithCompany(page: Page, label = "Owner") {
  const owner = newPerson(label);
  const company = `${label} Realty ${randomUUID().slice(0, 6)}`;
  await signUp(page, owner);
  await createCompany(page, company);
  return { owner, company };
}

/** Log in with Google (the FAKE page in tests). */
export async function logIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await chooseGoogleAccount(page, { email });
}

export async function logOut(page: Page) {
  const direct = page.getByRole("button", { name: "Log out" }).first();
  if (!(await direct.isVisible().catch(() => false))) {
    await page.getByTestId("user-menu-trigger").click();
  }
  await page.getByRole("button", { name: "Log out" }).first().click();
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
}

/** Turns on two-step login on the setup page and returns the secret. */
export async function setUpTwoStep(page: Page): Promise<string> {
  await page.goto("/account/two-step");
  await page.getByRole("button", { name: "Start setup" }).click();
  await expect(page.getByRole("img", { name: /QR code/ })).toBeVisible();
  const secret = (await page.getByTestId("totp-secret").textContent())!.trim();
  await page.getByLabel("6-digit code from the app").fill(totp(secret));
  await page.getByRole("button", { name: "Turn on two-step login" }).click();
  await expect(page.getByTestId("recovery-codes")).toBeVisible();
  return secret;
}

/** Runs `pnpm platform:create-admin` against the test database (as the owner would). */
export async function createPlatformAdmin(person: { name: string; email: string }) {
  const child = spawn("pnpm", ["platform:create-admin"], {
    cwd: REPO_ROOT,
    env: { ...process.env, ...serverEnv },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (d) => (output += d));
  child.stderr.on("data", (d) => (output += d));
  child.stdin.end(`${person.email}\n${person.name}\n`);
  const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
  if (code !== 0) throw new Error(`platform:create-admin failed: ${output}`);
  expect(output).toContain("Platform admin ready");
}

/**
 * Turns the free trial for new companies on or off in the TEST database (ADR 0075). The test
 * database keeps it on; end-to-end tests run one at a time, so a test may switch it off around
 * its own sign-up and must switch it back on afterwards.
 */
export async function setNewCompanyTrial(on: boolean) {
  const script = `
    import pg from "pg";
    const c = new pg.Client({ connectionString: process.env.E2E_OWNER_URL });
    await c.connect();
    await c.query("UPDATE platform_billing_config SET new_company_trial = $1 WHERE id = 1", [${on}]);
    await c.end();`;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    cwd: join(REPO_ROOT, "packages", "db"),
    env: { ...process.env, E2E_OWNER_URL: TEST_MIGRATION_DATABASE_URL },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stderr.on("data", (d) => (output += d));
  const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
  if (code !== 0) throw new Error(`could not change the trial setting: ${output}`);
}
