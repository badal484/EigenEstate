import { describe, expect, it } from "vitest";
import {
  canMoveTo,
  checkDltMatch,
  detectOptKeyword,
  emailFromText,
  estimateCostPaise,
  formatValue,
  insideSendingWindow,
  languageChain,
  nextSendingTime,
  pickLanguage,
  placeholdersIn,
  renderText,
  RenderError,
  STARTER_TEMPLATES,
  toDltText,
  toWhatsappPositional,
  tooLongDltValues,
  whatsappWindowOpen,
} from "../src/index.ts";
import { DEFAULT_CONTACT_RULES } from "../src/crm/contact-rules.ts";
import {
  hmacHex,
  metaSignature,
  plivoSignatureV3,
  readSignedToken,
  signToken,
  verifyMetaSignature,
  verifyPlivoSignature,
} from "../src/notify/signatures.ts";

/** India is UTC+05:30. */
const ist = (local: string) => new Date(`${local}+05:30`);

describe("language fallback chain", () => {
  it("is contact language, then company default, then English, without repeats", () => {
    expect(languageChain("ta", "hi")).toEqual(["ta", "hi", "en"]);
    expect(languageChain("hi", "hi")).toEqual(["hi", "en"]);
    expect(languageChain(null, "mr")).toEqual(["mr", "en"]);
    expect(languageChain("xx", undefined)).toEqual(["en"]);
  });

  it("uses the first language with an approved version and records the fallback", () => {
    expect(pickLanguage(["ta", "hi", "en"], new Set(["en", "hi"]))).toEqual({
      locale: "hi",
      fallbackFrom: "ta",
    });
    expect(pickLanguage(["hi", "en"], new Set(["hi"]))).toEqual({
      locale: "hi",
      fallbackFrom: null,
    });
    expect(pickLanguage(["ta"], new Set(["en"]))).toBeNull();
  });
});

describe("rendering with Indian formats", () => {
  const vars = [
    { name: "amount", type: "money" as const },
    { name: "due", type: "date" as const },
    { name: "at", type: "datetime" as const },
    { name: "phone", type: "phone" as const },
  ];
  const values = {
    name: "प्रिया",
    amount: "125000000",
    due: "2026-03-15",
    at: "2026-03-15T11:00:00.000Z",
    phone: "+919000012345",
  };

  it("formats money, dates and names in English", () => {
    const out = renderText(
      "Hi {{name}}, {{amount}} due {{due}}; visit {{at}}; call {{phone}}",
      values,
      vars,
      "en",
    );
    expect(out).toContain("प्रिया");
    expect(out).toContain("₹12,50,000");
    expect(out).toContain("15 March 2026");
    expect(out).toMatch(/15 March 2026.*4:30\s?pm/i);
    expect(out).toContain("+91 90000 12345");
  });

  it("formats money and month names in Hindi", () => {
    const out = renderText("{{amount}} · {{due}}", values, vars, "hi");
    expect(out).toContain("₹12,50,000");
    expect(out).toContain("15 मार्च 2026");
  });

  it("never sends a message with a missing or wrong variable", () => {
    expect(() => renderText("Hi {{name}}", {}, [], "en")).toThrow(RenderError);
    expect(() => formatValue("abc", "money", "en")).toThrow(RenderError);
    expect(() => formatValue("15/03/2026", "date", "en")).toThrow(RenderError);
    expect(() => formatValue("javascript:alert(1)", "url", "en")).toThrow(RenderError);
  });

  it("converts named placeholders to WhatsApp's numbered ones", () => {
    expect(placeholdersIn("{{a}} {{b}} {{a}}")).toEqual(["a", "b"]);
    expect(toWhatsappPositional("Hi {{name}}, {{amount}} for {{name}}")).toBe(
      "Hi {{1}}, {{2}} for {{1}}",
    );
  });

  it("builds escaped email HTML with an unsubscribe link and a plain-text version", () => {
    const email = emailFromText({
      subject: "S",
      text: "Hello <b>Ravi</b>\n\nSee https://example.com/x",
      locale: "en",
      companyName: "Asha & Co",
      unsubscribe: { url: "https://example.com/u?t=1", label: "Unsubscribe" },
    });
    expect(email.html).toContain("Hello &lt;b&gt;Ravi&lt;/b&gt;");
    expect(email.html).toContain('href="https://example.com/x"');
    expect(email.html).toContain("Asha &amp; Co");
    expect(email.text).toContain("Unsubscribe: https://example.com/u?t=1");
    // The plain-text version keeps the author's text as typed and adds no HTML markup.
    expect(email.text).toContain("Hello <b>Ravi</b>");
    expect(email.text).not.toMatch(/<(p|a|table|div|br)\b/);
  });
});

describe("DLT template matching", () => {
  const body = "Dear {{name}}, payment of {{amount}} is due on {{due}}. - {{company}}";

  it("matches the registered text exactly apart from variables", () => {
    expect(toDltText(body)).toBe("Dear {#var#}, payment of {#var#} is due on {#var#}. - {#var#}");
    expect(checkDltMatch(body, toDltText(body))).toEqual({ ok: true });
  });

  it("rejects any difference, a different number of variables, or no registration", () => {
    expect(checkDltMatch(body, toDltText(body).replace("Dear", "dear"))).toMatchObject({
      ok: false,
      reason: "TEXT_MISMATCH",
    });
    expect(checkDltMatch(body, "Dear {#var#}, payment is due. - {#var#}")).toMatchObject({
      ok: false,
      reason: "VARIABLE_COUNT",
    });
    expect(checkDltMatch(body, "")).toMatchObject({ ok: false, reason: "NOT_REGISTERED" });
  });

  it("finds variable values longer than the DLT limit", () => {
    expect(tooLongDltValues(body, { name: "x".repeat(31), amount: "₹1" })).toEqual(["name"]);
  });
});

describe("opt-out words", () => {
  it.each([
    ["STOP", "OPT_OUT"],
    ["  stop. ", "OPT_OUT"],
    ["Unsubscribe", "OPT_OUT"],
    ["Band karo", "OPT_OUT"],
    ["बंद करो", "OPT_OUT"],
    ["nako", "OPT_OUT"],
    ["નકો", null],
    ["બંધ કરો", "OPT_OUT"],
    ["START", "OPT_IN"],
    ["shuru karo!", "OPT_IN"],
    ["शुरू करो", "OPT_IN"],
    ["please don't stop sending prices", null],
    ["", null],
  ])("%s -> %s", (text, expected) => {
    expect(detectOptKeyword(text)).toBe(expected);
  });
});

describe("status ordering", () => {
  it("never moves a message backwards", () => {
    expect(canMoveTo("SENT", "DELIVERED")).toBe(true);
    expect(canMoveTo("DELIVERED", "SENT")).toBe(false);
    expect(canMoveTo("READ", "DELIVERED")).toBe(false);
    expect(canMoveTo("QUEUED", "READ")).toBe(true);
  });

  it("accepts FAILED only before delivery, and final statuses stay final", () => {
    expect(canMoveTo("SENT", "FAILED")).toBe(true);
    expect(canMoveTo("DELIVERED", "FAILED")).toBe(false);
    expect(canMoveTo("BLOCKED", "QUEUED")).toBe(false);
    expect(canMoveTo("SKIPPED", "SENT")).toBe(false);
    expect(canMoveTo("FAILED", "DELIVERED")).toBe(true);
  });

  it("allows a retry from SENDING back to QUEUED but not from SENT", () => {
    expect(canMoveTo("SENDING", "QUEUED")).toBe(true);
    expect(canMoveTo("SENT", "QUEUED")).toBe(false);
    expect(canMoveTo("SENDING", "BLOCKED")).toBe(true);
    expect(canMoveTo("SENT", "BLOCKED")).toBe(false);
  });
});

describe("WhatsApp 24-hour window", () => {
  const last = new Date("2026-12-05T10:00:00Z");
  it("is open for 24 hours after the customer's last message", () => {
    expect(whatsappWindowOpen(last, new Date("2026-12-05T10:00:01Z"))).toBe(true);
    expect(whatsappWindowOpen(last, new Date("2026-12-06T09:59:59Z"))).toBe(true);
    expect(whatsappWindowOpen(last, new Date("2026-12-06T10:00:00Z"))).toBe(false);
    expect(whatsappWindowOpen(null, new Date())).toBe(false);
  });
});

describe("quiet-hours scheduling (India time)", () => {
  it("sends at once inside 09:00 to 21:00", () => {
    const at = ist("2026-12-07T09:00:00");
    expect(insideSendingWindow(at)).toBe(true);
    expect(nextSendingTime(at)).toEqual(at);
    expect(insideSendingWindow(ist("2026-12-07T20:59:59"))).toBe(true);
  });

  it("moves 08:59 to 09:00 the same day", () => {
    expect(nextSendingTime(ist("2026-12-07T08:59:00")).toISOString()).toBe(
      ist("2026-12-07T09:00:00").toISOString(),
    );
  });

  it("moves 21:00 and later to 09:00 the next day", () => {
    expect(insideSendingWindow(ist("2026-12-07T21:00:00"))).toBe(false);
    expect(nextSendingTime(ist("2026-12-07T21:00:00")).toISOString()).toBe(
      ist("2026-12-08T09:00:00").toISOString(),
    );
    expect(nextSendingTime(ist("2026-12-07T23:59:00")).toISOString()).toBe(
      ist("2026-12-08T09:00:00").toISOString(),
    );
  });

  it("handles just after midnight India time (still the previous day in UTC)", () => {
    // 00:30 IST on 8 Dec is 19:00 UTC on 7 Dec.
    expect(nextSendingTime(ist("2026-12-08T00:30:00")).toISOString()).toBe(
      ist("2026-12-08T09:00:00").toISOString(),
    );
  });

  it("respects a stricter company window and avoided days", () => {
    const rules = {
      ...DEFAULT_CONTACT_RULES,
      quietEndsMinute: 10 * 60,
      quietStartsMinute: 19 * 60,
      avoidDays: [0],
    };
    // Saturday 19:30 -> Sunday avoided -> Monday 10:00.
    expect(nextSendingTime(ist("2026-12-05T19:30:00"), rules).toISOString()).toBe(
      ist("2026-12-07T10:00:00").toISOString(),
    );
  });
});

describe("cost estimates", () => {
  it("depend on channel and WhatsApp category; replies in the window are free", () => {
    expect(estimateCostPaise("WHATSAPP", "MARKETING")).toBeGreaterThan(
      estimateCostPaise("WHATSAPP", "UTILITY"),
    );
    expect(estimateCostPaise("WHATSAPP", "UTILITY", { freeForm: true })).toBe(0n);
    expect(estimateCostPaise("IN_APP", null)).toBe(0n);
  });
});

describe("starter templates", () => {
  it("are complete in English and Hindi for every channel, with declared variables", () => {
    const keys = STARTER_TEMPLATES.map((t) => t.key);
    for (const k of [
      "welcome",
      "enquiry_received",
      "site_visit_confirmed",
      "site_visit_reminder_1d",
      "site_visit_reminder_2h",
      "booking_confirmation",
      "payment_due_7d",
      "payment_due_3d",
      "payment_due_1d",
      "payment_due_today",
      "deadline_due_7d",
      "deadline_due_3d",
      "deadline_due_1d",
      "deadline_due_today",
      "payment_received",
      "document_requested",
      "document_received",
      "general_follow_up",
      "new_project_launch",
    ]) {
      expect(keys).toContain(k);
    }
    for (const t of STARTER_TEMPLATES) {
      const declared = t.variables.map((v) => v.name).sort();
      for (const locale of ["en", "hi"] as const) {
        const text = t.texts[locale];
        for (const part of [text.subject, text.body, text.sms]) {
          expect(part.trim(), `${t.key}/${locale}`).not.toBe("");
          for (const name of placeholdersIn(part))
            expect(declared, `${t.key}: ${name}`).toContain(name);
        }
        if (t.variables.some((v) => v.name === "company")) {
          expect(text.sms, `${t.key}/${locale} names the company`).toContain("{{company}}");
        }
      }
      // English and Hindi use the same variables.
      expect(placeholdersIn(t.texts.hi.body).sort()).toEqual(
        placeholdersIn(t.texts.en.body).sort(),
      );
    }
  });
});

describe("webhook signatures and signed links", () => {
  it("verifies Meta's X-Hub-Signature-256 over the raw body", () => {
    const body = Buffer.from('{"entry":[]}');
    const sig = metaSignature(body, "app-secret");
    expect(verifyMetaSignature(body, "app-secret", sig)).toBe(true);
    expect(verifyMetaSignature(body, "wrong-secret", sig)).toBe(false);
    expect(verifyMetaSignature(Buffer.from('{"entry": []}'), "app-secret", sig)).toBe(false);
    expect(verifyMetaSignature(body, "app-secret", undefined)).toBe(false);
  });

  it("verifies Plivo V3 signatures", () => {
    const params = { MessageUUID: "m1", Status: "delivered" };
    const sig = plivoSignatureV3("https://x/y", params, "n1", "token");
    expect(verifyPlivoSignature("https://x/y", params, "n1", "token", sig)).toBe(true);
    expect(
      verifyPlivoSignature("https://x/y", { ...params, Status: "failed" }, "n1", "token", sig),
    ).toBe(false);
  });

  it("signed tokens cannot be changed", () => {
    const t = signToken({ c: "contact-1" }, "secret");
    expect(readSignedToken(t, "secret")).toEqual({ c: "contact-1" });
    expect(readSignedToken(t, "other")).toBeNull();
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ c: "contact-2" })).toString("base64url");
    expect(readSignedToken(`${forged}.${sig}`, "secret")).toBeNull();
    expect(body).toBeTruthy();
    expect(hmacHex("x", "k")).toHaveLength(64);
  });
});
