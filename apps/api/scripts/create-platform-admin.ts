/**
 * Creates (or promotes) an Eigen Estate platform admin. Run: pnpm platform:create-admin
 *
 * Asks for the email (and, for a new person, name and password) in the terminal.
 * Never available through the website. Uses the migration owner login only to add the
 * platform_admins row, which the app login is not allowed to write.
 * The admin must set up two-step login at their first sign-in.
 */
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import pg from "pg";
import { createDb, createUser, lookupUserIdByEmail } from "@eigen/db";
import { checkPassword, emailSchema } from "@eigen/shared";
import { isCommonPassword, loadDotEnv } from "@eigen/shared/node";
import { hashPassword } from "../src/lib/security/passwords.ts";

loadDotEnv();
const appUrl = process.env.DATABASE_URL;
const ownerUrl = process.env.MIGRATION_DATABASE_URL;
if (!appUrl || !ownerUrl) {
  console.error("DATABASE_URL and MIGRATION_DATABASE_URL must be set (see .env.example).");
  process.exit(1);
}

const rl = createInterface({ input: stdin, output: stdout, terminal: stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
async function ask(question: string): Promise<string> {
  stdout.write(question);
  const next = await lines.next();
  if (next.done) throw new Error("No answer given");
  return next.value.trim();
}

const db = createDb({ url: appUrl, poolSize: 1 });
const owner = new pg.Client({ connectionString: ownerUrl });
try {
  const parsed = emailSchema.safeParse(await ask("Email of the platform admin: "));
  if (!parsed.success) throw new Error("That is not a valid email address.");
  const email = parsed.data;
  let userId = await lookupUserIdByEmail(db, email);
  if (userId) {
    console.log("An account with this email exists; it will be made a platform admin.");
  } else {
    const name = await ask("Full name: ");
    if (!name) throw new Error("A name is required.");
    if (stdin.isTTY)
      console.log("(The password is shown while you type; clear the terminal afterwards.)");
    const password = await ask("Password (at least 10 characters): ");
    const problems = checkPassword(password, { email, name, isCommon: isCommonPassword });
    if (problems.length) throw new Error(`Password not accepted: ${problems.join(", ")}`);
    const user = await createUser(db, {
      email,
      name,
      passwordHash: await hashPassword(password),
      verified: true,
    });
    userId = user.id;
    console.log("Account created.");
  }
  await owner.connect();
  const res = await owner.query(
    `INSERT INTO platform_admins (user_id, created_by) VALUES ($1, 'cli')
     ON CONFLICT (user_id) DO UPDATE SET status = 'ACTIVE' RETURNING id`,
    [userId],
  );
  await owner.query(
    `INSERT INTO platform_audit_events (admin_user_id, action, metadata)
     VALUES ($1, 'platform.admin.created', '{"via":"cli"}')`,
    [userId],
  );
  console.log(`Platform admin ready (id ${res.rows[0].id}).`);
  console.log("Sign in on the website; you will be asked to set up two-step login first.");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  rl.close();
  await owner.end().catch(() => {});
  await db.disconnect();
}
