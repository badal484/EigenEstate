/**
 * Key rotation for company secrets.
 *   pnpm keys:rotate            -> every company gets a NEW data key; all its secrets are
 *                                  re-encrypted with it (old keys are kept, marked RETIRED)
 *   pnpm keys:rotate --master   -> after changing MASTER_ENCRYPTION_KEY (and raising
 *                                  MASTER_ENCRYPTION_KEY_VERSION, old key listed in
 *                                  MASTER_ENCRYPTION_KEYS_PREVIOUS), re-wraps every data key
 *   --org <id>                  -> only one company
 * Prints counts only, never keys or secrets. Safe to run again.
 */
import { dbScriptsEnvSchema, parseEnv } from "@eigen/shared";
import { loadConfigOrExit, loadDotEnv } from "@eigen/shared/node";
import { createDb } from "../src/client.ts";
import { encryptionFromEnv } from "../src/crypto.ts";

loadDotEnv();
const env = loadConfigOrExit(() => parseEnv(dbScriptsEnvSchema));
const master = process.argv.includes("--master");
const orgArg = process.argv.indexOf("--org");
const onlyOrg = orgArg > 0 ? process.argv[orgArg + 1] : undefined;

const db = createDb({ url: env.DATABASE_URL });
const encryption = encryptionFromEnv(env);
try {
  const ids = onlyOrg
    ? [onlyOrg]
    : (
        await db.prisma.$queryRaw<Array<{ organization_id: string }>>`
          SELECT * FROM keys_organization_ids()`
      ).map((r) => r.organization_id);
  let total = 0;
  for (const id of ids) {
    const n = await db.withOrg(id, async (tx) =>
      master
        ? encryption.rewrapDataKeys(tx, id)
        : (await encryption.rotateDataKey(tx, id)).reencrypted,
    );
    total += n;
  }
  console.log(
    master
      ? `re-wrapped ${total} data key(s) in ${ids.length} company(ies)`
      : `new data key for ${ids.length} company(ies); re-encrypted ${total} secret(s)`,
  );
} finally {
  await db.disconnect();
}
