import { describe, expect, it } from "vitest";
import { addressUnderBase } from "./base-path.ts";

describe("addressUnderBase", () => {
  it("moves an address outside the base path under it, keeping the query", () => {
    expect(addressUnderBase("/app/", "/platform")).toBe("/app/platform");
    expect(addressUnderBase("/app/", "/contacts/1", "?q=a#x")).toBe("/app/contacts/1?q=a#x");
  });
  it("leaves addresses already under the base path alone", () => {
    expect(addressUnderBase("/app/", "/app")).toBeNull();
    expect(addressUnderBase("/app/", "/app/platform")).toBeNull();
  });
  it("does not treat a look-alike prefix as inside", () => {
    expect(addressUnderBase("/app/", "/apple")).toBe("/app/apple");
  });
  it("does nothing when the app is served at the root", () => {
    expect(addressUnderBase("/", "/platform")).toBeNull();
  });
});
