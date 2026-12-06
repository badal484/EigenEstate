import { describe, expect, it } from "vitest";
import { createFakeEmbeddings, EMBEDDING_DIMENSIONS, fakeVector } from "../src/embeddings/index.ts";
import { chunkPages } from "../src/knowledge/chunk.ts";
import { createRuleBasedModel, createScriptedModel } from "../src/model/fake.ts";
import { isWorkingTime, istMonthStart, workingHoursLabel } from "../src/runtime/hours.ts";
import {
  ADVISOR_CHANNEL_PERMISSIONS,
  ADVISOR_PERMISSIONS,
  ADVISOR_TOOLS,
  TOOL_NAMES,
  toolSpecs,
} from "../src/tools/index.ts";

const context = (message: string) => ({
  role: "user" as const,
  content: [
    {
      type: "text" as const,
      text: `<context>x</context>\n<customer_message>\n${message}\n</customer_message>`,
    },
  ],
});

describe("tool registry", () => {
  it("defines every tool once with a JSON object schema, a permission and a description", () => {
    expect(new Set(TOOL_NAMES).size).toBe(TOOL_NAMES.length);
    expect(TOOL_NAMES).toEqual(
      expect.arrayContaining([
        "search_properties",
        "get_project_details",
        "get_price_quote",
        "update_requirements",
        "create_enquiry",
        "get_visit_slots",
        "schedule_site_visit",
        "reschedule_site_visit",
        "cancel_site_visit",
        "send_media",
        "record_consent",
        "handoff_to_human",
        "verify_customer",
        "get_my_booking_summary",
        "get_next_payment",
        "search_knowledge",
        "create_service_request",
        "get_service_request_status",
      ]),
    );
    for (const spec of toolSpecs("WEB_CHAT")) {
      expect(spec.inputSchema.type, spec.name).toBe("object");
      expect(spec.description.length, spec.name).toBeGreaterThan(30);
    }
    for (const tool of ADVISOR_TOOLS) expect(ADVISOR_PERMISSIONS).toContain(tool.permission);
  });

  it("personal tools need a verified customer", () => {
    const personal = ADVISOR_TOOLS.filter((t) => t.needsVerified).map((t) => t.name);
    expect(personal).toEqual(
      expect.arrayContaining([
        "get_my_booking_summary",
        "get_next_payment",
        "cancel_site_visit",
        "create_service_request",
        "get_service_request_status",
      ]),
    );
    for (const channel of Object.keys(ADVISOR_CHANNEL_PERMISSIONS)) {
      expect(toolSpecs(channel as never).length).toBeGreaterThan(0);
    }
  });
});

describe("fake models", () => {
  it("the scripted model plays its steps in order and records requests", async () => {
    const m = createScriptedModel([
      { tools: [{ name: "search_properties", input: {} }] },
      { text: "Done" },
    ]);
    const first = await m.generate({ system: "s", messages: [context("hi")], tools: [] });
    expect(first.stopReason).toBe("tool_use");
    const second = await m.generate({ system: "s", messages: [context("hi")], tools: [] });
    expect(second.content).toEqual([{ type: "text", text: "Done" }]);
    expect(m.requests).toHaveLength(2);
  });

  it("the rule-based model picks tools from English, Hindi and Roman Hindi", async () => {
    const m = createRuleBasedModel();
    const pick = async (text: string) => {
      const r = await m.generate({ system: "", messages: [context(text)], tools: [] });
      return r.content.find((b) => b.type === "tool_use") as
        { name: string; input: Record<string, unknown> } | undefined;
    };
    expect(await pick("Show me 2 BHK under 80 lakh")).toMatchObject({
      name: "search_properties",
      input: { unitTypes: ["BHK2"], budgetMaxRupees: 8_000_000 },
    });
    expect((await pick("mujhe 3 bhk ghar chahiye 1.2 crore tak"))?.input).toMatchObject({
      unitTypes: ["BHK3"],
      budgetMaxRupees: 12_000_000,
    });
    expect((await pick("मुझे फ्लैट चाहिए"))?.name).toBe("search_properties");
    expect((await pick("Is there a swimming pool?"))?.name).toBe("search_knowledge");
    expect(await pick("hello")).toBeUndefined();
  });
});

describe("knowledge helpers", () => {
  it("chunks long text with page numbers and overlap", () => {
    const text = Array.from(
      { length: 40 },
      (_, i) => `Sentence number ${i} about the project amenities.`,
    ).join(" ");
    const chunks = chunkPages([{ page: 3, text }], 400, 60);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((c) => c.page === 3 && c.content.length <= 460)).toBe(true);
    expect(chunks.map((c) => c.position)).toEqual(chunks.map((_, i) => i));
  });

  it("fake embeddings are deterministic, normalised and closer for similar text", async () => {
    const [a, b, c] = await createFakeEmbeddings().embed(
      ["club house with gym", "club house and gym", "loan documents needed"],
      "document",
    );
    expect(a).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(fakeVector("same")).toEqual(fakeVector("same"));
    const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i]!, 0);
    expect(dot(a!, a!)).toBeCloseTo(1, 5);
    expect(dot(a!, b!)).toBeGreaterThan(dot(a!, c!));
  });
});

describe("working hours (India time)", () => {
  const hours = { workingDays: [1, 2, 3, 4, 5, 6], workStartMinute: 600, workEndMinute: 1140 };
  it("knows office hours and month starts", () => {
    expect(isWorkingTime(hours, new Date("2026-12-07T05:30:00Z"))).toBe(true); // Mon 11:00
    expect(isWorkingTime(hours, new Date("2026-12-06T05:30:00Z"))).toBe(false); // Sunday
    expect(isWorkingTime(hours, new Date("2026-12-07T14:00:00Z"))).toBe(false); // 19:30
    expect(istMonthStart(new Date("2026-12-01T00:00:00Z")).toISOString()).toBe(
      "2026-11-30T18:30:00.000Z",
    );
    expect(workingHoursLabel(hours)).toBe("Mon, Tue, Wed, Thu, Fri, Sat 10:00-19:00");
  });
});
