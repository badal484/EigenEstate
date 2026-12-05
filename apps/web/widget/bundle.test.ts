// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildWidget } from "./plugin.ts";

describe("widget bundle", () => {
  it("is one small script with every language's widget texts", async () => {
    const code = await buildWidget(true);
    expect(code).not.toMatch(/\bimport\b|\brequire\(/);
    // Non-ASCII text is escaped, so the file works whatever encoding the website uses.
    expect(code).toContain("\\u0939\\u092E\\u0938\\u0947");
    expect(code).toContain("Chat with us");
    // Small enough for any website: a few kilobytes gzipped.
    expect(Buffer.byteLength(code)).toBeLessThan(40_000);
    expect(readFileSync(new URL("./eigen-chat.ts", import.meta.url), "utf8")).not.toContain(
      "innerHTML",
    );
  });
});
