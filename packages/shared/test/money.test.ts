import { describe, expect, it } from "vitest";
import {
  addMoney,
  compareMoney,
  formatIndianWords,
  formatMoney,
  fromMoneyJson,
  money,
  parseRupees,
  subtractMoney,
  sumMoney,
  toMoneyJson,
} from "../src/money.ts";

const rupees = (r: number) => money(BigInt(r) * 100n);

describe("money", () => {
  it("formats in Indian style without paise when whole", () => {
    expect(formatMoney(rupees(1250000))).toBe("₹12,50,000");
    expect(formatMoney(rupees(10_00_00_000))).toBe("₹10,00,00,000");
    expect(formatMoney(money(199950n))).toBe("₹1,999.50");
    expect(formatMoney(rupees(5), { alwaysShowPaise: true })).toBe("₹5.00");
    expect(formatMoney(money(-150n))).toBe("-₹1.50");
  });

  it("formats beyond the float-safe range exactly", () => {
    // 2^63-1 paise; a float would lose the last digits.
    const huge = money(9223372036854775807n);
    expect(formatMoney(huge)).toBe("₹92,23,37,20,36,85,47,758.07");
  });

  it("formats with the selected language", () => {
    expect(formatMoney(rupees(1250000), { locale: "hi" })).toBe("₹12,50,000");
  });

  it("writes lakh and crore", () => {
    expect(formatIndianWords(rupees(1250000))).toBe("₹12.5 lakh");
    expect(formatIndianWords(rupees(1_25_00_000))).toBe("₹1.25 crore");
    expect(formatIndianWords(rupees(1_00_000))).toBe("₹1 lakh");
    expect(formatIndianWords(rupees(99_999))).toBe("₹99,999");
    expect(formatIndianWords(rupees(1_23_45_678))).toBe("₹1.23 crore");
    expect(formatIndianWords(rupees(4_50_00_000), { locale: "hi" })).toBe("₹4.5 करोड़");
  });

  it("adds and subtracts exactly", () => {
    expect(addMoney(money(10n), money(20n)).amountMinor).toBe(30n);
    expect(subtractMoney(money(10n), money(25n)).amountMinor).toBe(-15n);
    // 0.1 + 0.2 problem does not exist with minor units.
    expect(sumMoney([money(10n), money(20n)]).amountMinor).toBe(30n);
    expect(compareMoney(money(5n), money(6n))).toBe(-1);
  });

  it("refuses floats and bad input", () => {
    expect(() => money(10.5)).toThrow(RangeError);
    expect(() => money("12.50")).toThrow(RangeError);
    expect(() => parseRupees("12.505")).toThrow(RangeError);
    expect(() => parseRupees("abc")).toThrow(RangeError);
  });

  it("parses rupee text without floating point", () => {
    expect(parseRupees("₹12,50,000").amountMinor).toBe(125000000n);
    expect(parseRupees("1,999.5").amountMinor).toBe(199950n);
    expect(parseRupees("Rs. 10.05").amountMinor).toBe(1005n);
    expect(parseRupees("-3").amountMinor).toBe(-300n);
  });

  it("round-trips through JSON as a string", () => {
    const m = money(123456789012345678n);
    expect(JSON.stringify(toMoneyJson(m))).toBe(
      '{"amountMinor":"123456789012345678","currency":"INR"}',
    );
    expect(fromMoneyJson(toMoneyJson(m))).toEqual(m);
  });
});
