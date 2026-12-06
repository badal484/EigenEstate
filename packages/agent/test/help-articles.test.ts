import { describe, expect, it } from "vitest";
import { HELP_CATEGORIES } from "@eigen/shared";
import { SCREEN_ARTICLES } from "../src/support/screen-articles.ts";
import { STARTER_ARTICLES } from "../src/support/starter-articles.ts";

const ALL = [...STARTER_ARTICLES, ...SCREEN_ARTICLES];

/** The first part of each main screen's address: the "?" panel looks articles up by it. */
const MAIN_SCREENS = [
  "home",
  "inbox",
  "contacts",
  "deals",
  "visits",
  "tasks",
  "projects",
  "listings",
  "bookings",
  "campaigns",
  "journeys",
  "advisor",
  "voice",
  "documents",
  "deadlines",
  "partners",
  "partner-portal",
  "service",
  "reports",
  "team",
  "billing",
  "support",
  "data",
  "account",
  "notifications",
];

describe("help articles", () => {
  it("every main screen has at least one article in its Help panel", () => {
    const missing = MAIN_SCREENS.filter((s) => !ALL.some((a) => a.screens.includes(s)));
    expect(missing).toEqual([]);
  });

  it("slugs are unique and every article is complete in English and Hindi", () => {
    expect(new Set(ALL.map((a) => a.slug)).size).toBe(ALL.length);
    for (const a of ALL) {
      expect(HELP_CATEGORIES).toContain(a.category);
      for (const t of [a.en, a.hi]) {
        expect(t.title.trim(), a.slug).not.toBe("");
        expect(t.body.trim().length, a.slug).toBeGreaterThan(80);
      }
    }
  });

  it("articles name today's menus, not the old Settings paths", () => {
    for (const a of ALL) {
      expect(a.en.body, a.slug).not.toMatch(/\(Settings >|Go to Settings >|under Settings >/);
    }
  });
});
