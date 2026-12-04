import { describe, expect, it } from "vitest";
import { safeNext } from "./Guards.tsx";

describe("safeNext", () => {
  it("allows pages of this app and refuses other sites", () => {
    expect(safeNext("?next=%2Fteam")).toBe("/team");
    expect(safeNext("?next=%2Finvite%3Fx%3D1")).toBe("/invite?x=1");
    expect(safeNext("")).toBe("/");
    expect(safeNext("?next=https%3A%2F%2Fevil.example.com")).toBe("/");
    expect(safeNext("?next=%2F%2Fevil.example.com")).toBe("/");
    expect(safeNext("?next=%2F%5Cevil.example.com")).toBe("/");
  });
});
