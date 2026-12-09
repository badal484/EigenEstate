import { describe, expect, it } from "vitest";
import { checkEmailCatalogs } from "../src/email/check.ts";
import { fill, renderEmail } from "../src/email/render.ts";
import { EMAIL_TEMPLATES, untranslatedEmailLocales } from "../src/email/templates.ts";

const vars = {
  name: "Asha <script>",
  inviter: "Ravi",
  company: "Asha & Sons",
  role: "Agent",
  expires: "11 Dec 2026",
  time: "4 Dec 2026, 4:15 pm",
  device: "Chrome on macOS",
  from: "Ravi",
  to: "Meera",
  granter: "Ravi",
  customer: "Meera Test",
  when: "5 Dec 2026, 11:00 am",
  place: "Test Heights, Pune",
};

describe("email templates", () => {
  it("English and Hindi are complete with matching placeholders", () => {
    const { problems, untranslated } = checkEmailCatalogs();
    expect(problems).toEqual([]);
    expect(untranslated).not.toContain("en");
    expect(untranslated).not.toContain("hi");
    expect(untranslatedEmailLocales()).toContain("ta");
  });

  it.each(EMAIL_TEMPLATES)("%s renders in en and hi with every placeholder filled", (id) => {
    for (const locale of ["en", "hi", "ta"] as const) {
      const out = renderEmail(id, locale, vars, "http://localhost:5173/x#token=abc");
      expect(out.subject).not.toMatch(/\{\w+\}/);
      expect(out.text).not.toMatch(/\{\w+\}/);
      expect(out.html).not.toMatch(/\{\w+\}/);
      expect(out.html).toContain(`lang="${locale}"`);
    }
  });

  it("escapes values in HTML and keeps the text version readable", () => {
    const out = renderEmail("invite", "en", vars, "http://localhost:5173/invite#token=a&b");
    expect(out.html).toContain("Asha &lt;script&gt;");
    expect(out.html).not.toContain("<script>");
    expect(out.html).toContain("Asha &amp; Sons");
    expect(out.html).toContain('href="http://localhost:5173/invite#token=a&amp;b"');
    expect(out.text).toContain("Accept the invitation: http://localhost:5173/invite#token=a&b");
    expect(out.subject).toBe("Ravi invited you to join Asha & Sons on Eigen Estate");
  });

  it("Hindi emails are in Hindi", () => {
    const out = renderEmail("reset_password", "hi", { name: "आशा" }, "http://x/reset");
    expect(out.subject).toBe("अपना पासवर्ड रीसेट करें");
    expect(out.text).toContain("नमस्ते आशा,");
  });

  it("fill leaves unknown placeholders visible", () => {
    expect(fill("Hi {name} {missing}", { name: "A" })).toBe("Hi A {missing}");
  });
});

describe("platform email logo", () => {
  it("puts the logo at the top of the card and drops the plain Eigen Estate heading", async () => {
    const { withPlatformLogo, PLATFORM_LOGO_CID } =
      await import("../src/notify/adapters/platform-email.ts");
    const html = `<body>\n<div style="max-width:560px;margin:0 auto">\n<p style="margin:0">Eigen Estate</p>\n<p>Hello</p></div>`;
    const out = withPlatformLogo(html);
    expect(out).toContain(`<img src="cid:${PLATFORM_LOGO_CID}"`);
    expect(out).not.toContain(">Eigen Estate</p>");
    expect(out.indexOf("cid:")).toBeLessThan(out.indexOf("Hello"));
  });

  it("keeps a company name under the logo and leaves other HTML alone", async () => {
    const { withPlatformLogo } = await import("../src/notify/adapters/platform-email.ts");
    const card = `<div style="max-width:560px;margin:0 auto">\n<p style="margin:0">Asha Realty</p>`;
    expect(withPlatformLogo(card)).toContain("Asha Realty");
    expect(withPlatformLogo("<p>plain</p>")).toBe("<p>plain</p>");
  });
});
