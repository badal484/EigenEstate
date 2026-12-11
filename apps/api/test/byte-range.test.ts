import { describe, expect, it } from "vitest";
import { parseByteRange } from "../src/lib/byte-range.ts";

describe("parseByteRange", () => {
  it("gives the whole file without a usable header", () => {
    expect(parseByteRange(undefined, 100)).toEqual({ kind: "whole" });
    expect(parseByteRange("items=0-1", 100)).toEqual({ kind: "whole" });
    expect(parseByteRange("bytes=0-1,5-6", 100)).toEqual({ kind: "whole" });
    expect(parseByteRange("bytes=-", 100)).toEqual({ kind: "whole" });
  });
  it("answers the ranges browsers ask", () => {
    expect(parseByteRange("bytes=0-1", 100)).toEqual({ kind: "part", start: 0, end: 1 });
    expect(parseByteRange("bytes=0-", 100)).toEqual({ kind: "part", start: 0, end: 99 });
    expect(parseByteRange("bytes=90-500", 100)).toEqual({ kind: "part", start: 90, end: 99 });
    expect(parseByteRange("bytes=-10", 100)).toEqual({ kind: "part", start: 90, end: 99 });
    expect(parseByteRange("bytes=-500", 100)).toEqual({ kind: "part", start: 0, end: 99 });
  });
  it("refuses a range outside the file", () => {
    expect(parseByteRange("bytes=100-", 100)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRange("bytes=5-2", 100)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRange("bytes=-0", 100)).toEqual({ kind: "unsatisfiable" });
    expect(parseByteRange("bytes=0-", 0)).toEqual({ kind: "unsatisfiable" });
  });
});
