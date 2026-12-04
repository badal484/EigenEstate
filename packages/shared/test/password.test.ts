import { describe, expect, it } from "vitest";
import { isCommonPassword } from "../src/node.ts";
import { checkPassword, passwordBaseWord, passwordStrength } from "../src/password.ts";

const ctx = { isCommon: isCommonPassword };

describe("password rules", () => {
  it("requires at least 10 characters", () => {
    expect(checkPassword("Sh0rt!pw", ctx)).toContain("TOO_SHORT");
    expect(checkPassword("long enough mango tree", ctx)).toEqual([]);
  });

  it("blocks common passwords, including decorated versions", () => {
    expect(isCommonPassword("password")).toBe(true);
    expect(checkPassword("password1234", ctx)).toContain("TOO_COMMON");
    expect(checkPassword("P@ssw0rd2024!", ctx)).toContain("TOO_COMMON");
    expect(checkPassword("qwertyuiop", ctx)).toContain("TOO_COMMON");
    expect(passwordBaseWord("Sunshine123!!")).toBe("sunshine");
  });

  it("blocks passwords containing the person's email name or name", () => {
    expect(checkPassword("priyasharma-2026", { email: "priyasharma@example.com" })).toContain(
      "CONTAINS_PERSONAL_INFO",
    );
    expect(checkPassword("my rohan house key", { name: "Rohan Verma" })).toContain(
      "CONTAINS_PERSONAL_INFO",
    );
  });

  it("scores strength from 0 to 4", () => {
    expect(passwordStrength("")).toBe(0);
    expect(passwordStrength("abc")).toBe(0);
    expect(passwordStrength("aaaaaaaaaaaa")).toBeLessThanOrEqual(1);
    expect(passwordStrength("tiger-lake-92")).toBeGreaterThanOrEqual(1);
    expect(passwordStrength("Correct-Horse-Battery-9")).toBe(4);
  });
});
