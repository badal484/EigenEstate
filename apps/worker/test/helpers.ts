import { Writable } from "node:stream";
import { parseEnv, workerEnvSchema } from "@eigen/shared";
import { createLogger } from "@eigen/shared/node";
import { testDatabaseUrls } from "@eigen/db/testing";

export function testLogger() {
  const lines: string[] = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { logger: createLogger({ name: "worker-test", level: "debug" }, sink), lines };
}

export function testWorkerEnv(overrides: Record<string, string> = {}) {
  return parseEnv(workerEnvSchema, {
    NODE_ENV: "test",
    DATABASE_URL: testDatabaseUrls().app,
    ...overrides,
  });
}
