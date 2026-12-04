import { describe, expect, it } from "vitest";
import { ErrorCode, errorMessage } from "../src/errors.ts";

describe("error messages", () => {
  it("has an English message for every code", () => {
    for (const code of Object.values(ErrorCode)) expect(errorMessage(code, "en")).toBeTruthy();
  });

  it("translates when available and falls back to English otherwise", () => {
    expect(errorMessage("NOT_FOUND", "hi")).toBe("आप जो खोज रहे थे वह हमें नहीं मिला।");
    expect(errorMessage("NOT_FOUND", "ta")).toBe(errorMessage("NOT_FOUND", "en"));
  });
});
