import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { EigenChatWidget, parseSse, type WidgetTexts } from "./eigen-chat.ts";

const dir = join(process.cwd(), "src/locales");
const texts: WidgetTexts = Object.fromEntries(
  readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => [f.replace(".json", ""), JSON.parse(readFileSync(join(dir, f), "utf8")).widget]),
);

const baseConfig = {
  enabled: true,
  advisorName: "Asha",
  companyName: "Sunrise Homes",
  color: "#123456",
  logoUrl: null,
  privacyUrl: "https://homes.example.com/privacy",
  languages: ["en", "hi"],
  consentText: { en: "I agree to the privacy notice." },
  consentVersion: "1",
  greeting: {},
  offline: false,
  whatsappNumber: null,
};

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function sse(events: Array<[string, unknown]>) {
  const body = events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function mounted(
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
  locale?: string,
) {
  document.body.innerHTML = "";
  const w = new EigenChatWidget({
    siteKey: "sk_test_key_123",
    api: "https://api.example.com",
    texts,
    fetch: vi.fn(fetchImpl) as unknown as typeof fetch,
    storage: memoryStorage(),
    locale,
  });
  await w.start();
  return w;
}

describe("parseSse", () => {
  it("returns complete events and keeps the unfinished rest", () => {
    const r = parseSse('event: typing\ndata: {}\n\nevent: delta\ndata: {"text":"Hi"}\n\nevent: do');
    expect(r.events).toEqual([
      { event: "typing", data: "{}" },
      { event: "delta", data: '{"text":"Hi"}' },
    ]);
    expect(r.rest).toBe("event: do");
  });
});

describe("chat widget", () => {
  it("shows nothing when the chat is off and there is no WhatsApp", async () => {
    const w = await mounted(async () => json({ ...baseConfig, enabled: false }));
    expect(w.root.querySelector(".launcher")).toBeNull();
  });

  it("asks for consent, starts a chat and shows replies as plain text", async () => {
    const calls: string[] = [];
    const w = await mounted(async (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.includes("/config")) return json(baseConfig);
      if (url.endsWith("/session")) return json({ token: "tok.sig", sessionId: "s1" });
      if (url.endsWith("/messages") && init?.method === "POST") {
        return sse([
          ["message", {}],
          ["delta", { text: "<img src=x onerror=alert(1)>" }],
          [
            "done",
            {
              customer: {
                id: "c1",
                role: "CUSTOMER",
                text: "Hi",
                quickReplies: [],
                media: null,
                createdAt: "2026-12-05T10:00:00Z",
              },
              reply: {
                id: "r1",
                role: "ADVISOR",
                text: "<img src=x onerror=alert(1)>",
                quickReplies: ["2 BHK"],
                media: null,
                createdAt: "2026-12-05T10:00:01Z",
              },
              withTeam: false,
            },
          ],
        ]);
      }
      if (url.includes("/messages")) return json({ items: [], withTeam: false });
      return json({}, 404);
    });
    const launcher = w.root.querySelector<HTMLButtonElement>(".launcher")!;
    expect(launcher.textContent).toBe("Chat with us");
    await w.toggle(true);
    const form = w.root.querySelector<HTMLFormElement>("form.screen")!;
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(w.root.querySelector(".error")?.textContent).toMatch(/tick the box/);
    form.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked = true;
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await vi.waitFor(() => expect(w.root.querySelector("form.composer")).not.toBeNull());
    await w.send("Hi");
    const reply = [...w.root.querySelectorAll(".msg.ADVISOR")].at(-1)!;
    expect(reply.querySelector("img")).toBeNull();
    expect(reply.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(w.root.querySelector(".quick button")?.textContent).toBe("2 BHK");
    expect(calls).toContain("POST https://api.example.com/api/v1/public/advisor/session");
  });

  it("shows the offline form outside office hours, in Hindi when chosen", async () => {
    const w = await mounted(
      async () => json({ ...baseConfig, offline: true, languages: ["hi", "en"] }),
      "hi",
    );
    await w.toggle(true);
    expect(w.root.querySelector("form.screen")?.textContent).toContain("ऑफ़लाइन");
  });
});
