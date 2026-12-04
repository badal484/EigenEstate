import { describe, expect, it } from "vitest";
import { z } from "zod";
import { booleanFlag, EnvError, nodeEnvSchema, parseEnv, refineDemoLogin } from "../src/env.ts";

const schema = z
  .object({
    NODE_ENV: nodeEnvSchema,
    ENABLE_DEMO_LOGIN: booleanFlag(false),
    REQUIRED_URL: z.url(),
  })
  .superRefine(refineDemoLogin);

describe("env", () => {
  it("defaults demo login to off", () => {
    const env = parseEnv(schema, { REQUIRED_URL: "http://localhost" });
    expect(env.ENABLE_DEMO_LOGIN).toBe(false);
    expect(env.NODE_ENV).toBe("development");
  });

  it("lists every problem clearly", () => {
    try {
      parseEnv(schema, { ENABLE_DEMO_LOGIN: "yes" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvError);
      const message = (error as Error).message;
      expect(message).toContain("ENABLE_DEMO_LOGIN");
      expect(message).toContain("REQUIRED_URL");
    }
  });

  it("refuses demo login in production", () => {
    expect(() =>
      parseEnv(schema, {
        NODE_ENV: "production",
        ENABLE_DEMO_LOGIN: "true",
        REQUIRED_URL: "http://x",
      }),
    ).toThrow(/ENABLE_DEMO_LOGIN: Must be false when NODE_ENV=production/);
    expect(
      parseEnv(schema, {
        NODE_ENV: "development",
        ENABLE_DEMO_LOGIN: "true",
        REQUIRED_URL: "http://x",
      }).ENABLE_DEMO_LOGIN,
    ).toBe(true);
  });

  it("treats empty values as missing", () => {
    expect(() => parseEnv(schema, { REQUIRED_URL: "" })).toThrow(/REQUIRED_URL/);
  });
});
