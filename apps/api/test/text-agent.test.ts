import type { TextAgentApp } from "../src/routes/voice/text-agent.ts";
import { describe, expect, it, vi } from "vitest";
import { type ModelAdapter, ModelError } from "@eigen/agent";
import { createTextAgent } from "../src/routes/voice/text-agent.ts";

const CALL_ID = "7a6b1c3e-0000-4000-8000-000000000001";

/** A stand-in for the voice gateway: answers the few internal calls a text turn makes. */
function fakeGateway() {
  const spoken: string[] = [];
  const inject = vi.fn(async (req: { url: string; payload: string }) => {
    const body = JSON.parse(req.payload) as { text?: string };
    const path = req.url.replace("/api/v1/internal/voice", "");
    let json: unknown = { ok: true };
    if (path.endsWith("/start")) {
      json = {
        callId: CALL_ID,
        callToken: "call-token",
        locale: "en",
        system: "sys",
        correction: "",
        opening: "Hello, this is the AI assistant.",
        tools: [],
        model: { provider: "gemini", name: "gemini:test", maxTokens: 200 },
        phrases: { en: { fallback: "Sorry, let me get a colleague to help you." } },
        fillers: {},
      };
    } else if (path.endsWith("/caller")) {
      json = {
        locale: "en",
        action: "RESPOND",
        reason: null,
        sayFirst: [],
        modelMessage: body.text,
      };
    } else if (path.endsWith("/agent")) {
      spoken.push(body.text ?? "");
    }
    return { statusCode: 200, body: JSON.stringify(json), json: () => json };
  });
  return { app: { inject, log: { warn: vi.fn() } } as unknown as TextAgentApp, spoken };
}

describe("Talk to the advisor, text mode", () => {
  it("says the fallback line when the model fails, instead of failing the turn", async () => {
    const { app, spoken } = fakeGateway();
    const model: ModelAdapter = {
      name: "gemini:test",
      generate: vi.fn().mockRejectedValue(new ModelError("UNAVAILABLE", "model error 404")),
    };
    const agent = createTextAgent(app, "service-token", model);
    await agent.begin(CALL_ID);
    const out = await agent.turn(CALL_ID, "Do you have a 2BHK in Baner?");
    expect(out.lines.map((l) => l.text)).toEqual(["Sorry, let me get a colleague to help you."]);
    expect(out.ended).toBe(false);
    expect(spoken).toContain("Sorry, let me get a colleague to help you.");
  });
});
