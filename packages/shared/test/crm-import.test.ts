import { describe, expect, it } from "vitest";
import {
  buildLeadFormSnippet,
  LEAD_FORM_LABELS,
  LOCALE_CODES,
  parseConsentCell,
  parseFacing,
  parseIndianAmount,
  parsePurpose,
  parseUnitType,
  projectKey,
  projectNameFromCell,
  splitList,
  suggestMapping,
} from "../src/index.ts";

describe("CSV import field parsing", () => {
  it("reads unit types as people type them", () => {
    expect(parseUnitType("2 BHK")).toBe("BHK2");
    expect(parseUnitType("2.5bhk")).toBe("BHK2_5");
    expect(parseUnitType("BHK3")).toBe("BHK3");
    expect(parseUnitType("1RK")).toBe("STUDIO");
    expect(parseUnitType("6 BHK")).toBe("BHK5_PLUS");
    expect(parseUnitType("4.5 BHK")).toBe("BHK4_5");
    expect(parseUnitType("3.5bhk")).toBe("BHK3_5");
    expect(parseUnitType("villa")).toBe("VILLA");
    expect(parseUnitType("9 rooms")).toBeNull();
    expect(parseUnitType("")).toBeNull();
  });

  it("reads Indian amounts exactly (no floating point)", () => {
    expect(parseIndianAmount("12,50,000")).toBe(125_000_000n);
    expect(parseIndianAmount("₹ 85 L")).toBe(850_000_000n);
    expect(parseIndianAmount("85 lakh")).toBe(850_000_000n);
    expect(parseIndianAmount("1.2 Cr")).toBe(1_200_000_000n);
    expect(parseIndianAmount("1.25 crore")).toBe(1_250_000_000n);
    expect(parseIndianAmount("1999.50")).toBe(199_950n);
    expect(parseIndianAmount("1.234")).toBeNull();
    expect(parseIndianAmount("about 50")).toBeNull();
  });

  it("reads facing, purpose, consent and lists", () => {
    expect(parseFacing("north-east")).toBe("NORTH_EAST");
    expect(parseFacing("NE")).toBe("NORTH_EAST");
    expect(parseFacing("up")).toBeNull();
    expect(parsePurpose("buy")).toBe("BUY_SELF_USE");
    expect(parsePurpose("let out")).toBe("LET_OUT");
    expect(parseConsentCell("Yes")).toBe("SERVICE");
    expect(parseConsentCell("marketing")).toBe("MARKETING");
    expect(parseConsentCell("")).toBe("NONE");
    expect(parseConsentCell("maybe")).toBeNull();
    expect(splitList("Baner; Aundh | Wakad;")).toEqual(["Baner", "Aundh", "Wakad"]);
  });

  it("suggests a mapping from common column names, each column used once", () => {
    expect(suggestMapping("CONTACTS", ["Full Name", "Mobile No.", "E-mail", "Remarks"])).toEqual({
      name: "Full Name",
      phone: "Mobile No.",
      email: "E-mail",
      notes: "Remarks",
    });
    const units = suggestMapping("UNITS", ["Wing", "Flat No", "Floor", "BHK", "Carpet Area"]);
    expect(units).toMatchObject({
      tower: "Wing",
      unitNumber: "Flat No",
      unitType: "BHK",
      carpetAreaSqft: "Carpet Area",
    });
  });
});

describe("website form snippet", () => {
  it("has labels in every supported language", () => {
    for (const code of LOCALE_CODES) {
      const l = LEAD_FORM_LABELS[code];
      expect(Object.values(l).every((v) => v.trim().length > 0)).toBe(true);
    }
  });

  it("escapes the consent text and carries the honeypot field", () => {
    const html = buildLeadFormSnippet({
      apiUrl: "http://localhost:4000",
      siteKey: "sk_test",
      locale: "hi",
      consentText: 'I agree <b>"now"</b>',
    });
    expect(html).toContain("&lt;b&gt;&quot;now&quot;&lt;/b&gt;");
    expect(html).toContain('name="website"');
    expect(html).toContain("http://localhost:4000/api/v1/public/leads");
    expect(html).toContain("पूछताछ भेजें");
  });
});

describe("project names from a CSV cell", () => {
  it("keeps real project names and drops cells that name no project", () => {
    expect(projectNameFromCell("  Sattva La Vita ")).toBe("Sattva La Vita");
    expect(projectNameFromCell("Brigade-avalone")).toBe("Brigade avalone");
    expect(projectNameFromCell("Brigade Cosmopolis | Brigade Cosmopolis Bangalore")).toBe(
      "Brigade Cosmopolis",
    );
    for (const junk of ["", "Others", "NA", "n/a", "none", "Prestige projects"]) {
      expect(projectNameFromCell(junk)).toBeNull();
    }
    expect(projectNameFromCell("3 BHK MULTISTOREY APARTMENT IN WHITEFIELD")).toBeNull();
    expect(projectNameFromCell("2BHK in Hebbal")).toBeNull();
    expect(projectNameFromCell("x".repeat(81))).toBeNull();
  });

  it("matches the same project however it is written", () => {
    expect(projectKey("Total Environment After The Rain")).toBe(
      projectKey("total environment after the  rain"),
    );
    expect(projectKey("Sattva LA VITA")).toBe(projectKey("Sattva La Vita"));
    expect(projectKey("Sattva La Vita")).not.toBe(projectKey("Sattva Lumina"));
  });
});
