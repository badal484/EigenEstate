import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AdvisorConfig,
  createGeminiModel,
  DEFAULT_GEMINI_MODEL,
  estimateCostPaise,
  type ModelError,
  modelFromConfig,
  resolveAdvisorModelName,
  resolveAdvisorProvider,
} from "../src/index.ts";

const baseConfig: AdvisorConfig = {
  ADVISOR_MODEL_PROVIDER: "auto",
  ADVISOR_MODEL: "claude-opus-5-5",
  ADVISOR_EFFORT: "low",
  ADVISOR_MAX_TOKENS: 4096,
  ADVISOR_USD_INR_RATE: 85,
  EMBEDDING_PROVIDER: "auto",
  ADVISOR_SECRET: "local-dev-only-secret-0123456789012345",
  API_PUBLIC_URL: "http://localhost:4000",
};

function sseResponse(events: unknown[]): Response {
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

describe("flexible provider resolution", () => {
  it("picks fake when no keys are set", () => {
    expect(resolveAdvisorProvider(baseConfig)).toBe("fake");
    expect(modelFromConfig(baseConfig).name).toBe("fake-rules");
  });

  it("picks gemini when only GEMINI_API_KEY is set and swaps default claude model", () => {
    const cfg = { ...baseConfig, GEMINI_API_KEY: "gem-test" };
    expect(resolveAdvisorProvider(cfg)).toBe("gemini");
    expect(resolveAdvisorModelName(cfg, "gemini")).toBe(DEFAULT_GEMINI_MODEL);
    expect(modelFromConfig(cfg).name).toBe(`gemini:${DEFAULT_GEMINI_MODEL}`);
  });

  it("picks gemini when both keys are set and ADVISOR_MODEL is a gemini model", () => {
    const cfg = {
      ...baseConfig,
      ANTHROPIC_API_KEY: "ant-test",
      GEMINI_API_KEY: "gem-test",
      ADVISOR_MODEL: "gemini-2.5-pro",
    };
    expect(resolveAdvisorProvider(cfg)).toBe("gemini");
    expect(modelFromConfig(cfg).name).toBe("gemini:gemini-2.5-pro");
  });

  it("respects explicit ADVISOR_MODEL_PROVIDER=gemini even with default claude ADVISOR_MODEL", () => {
    const cfg: AdvisorConfig = {
      ...baseConfig,
      ANTHROPIC_API_KEY: "ant-test",
      GEMINI_API_KEY: "gem-test",
      ADVISOR_MODEL_PROVIDER: "gemini",
    };
    expect(resolveAdvisorProvider(cfg)).toBe("gemini");
    expect(modelFromConfig(cfg).name).toBe(`gemini:${DEFAULT_GEMINI_MODEL}`);
  });

  it("estimates cost for gemini models", () => {
    const paise = estimateCostPaise(
      "gemini:gemini-2.5-flash",
      { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      85,
    );
    expect(paise).toBe(2550n); // $0.30 * 85 * 100
  });
});

describe("createGeminiModel", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("streams text and tool calls and maps tool_result back with function name", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        sseResponse([
          {
            modelVersion: "gemini-2.5-flash",
            candidates: [{ content: { parts: [{ text: "Let me check " }] } }],
          },
          {
            candidates: [
              {
                content: {
                  parts: [
                    { text: "that." },
                    { functionCall: { name: "search_projects", args: { city: "Pune" } } },
                  ],
                },
                finishReason: "STOP",
              },
            ],
            usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 15 },
          },
        ]),
      )
      .mockResolvedValueOnce(
        sseResponse([
          {
            candidates: [
              {
                content: { parts: [{ text: "Found 2 projects in Pune." }] },
                finishReason: "STOP",
              },
            ],
            usageMetadata: { promptTokenCount: 180, candidatesTokenCount: 8 },
          },
        ]),
      );
    vi.stubGlobal("fetch", fetchMock);

    const model = createGeminiModel({
      apiKey: "test-gemini-key",
      model: "gemini-2.5-flash",
      maxTokens: 1024,
      effort: "low",
    });

    const deltas: string[] = [];
    const first = await model.generate({
      system: "Be helpful.",
      messages: [{ role: "user", content: [{ type: "text", text: "Flats in Pune?" }] }],
      tools: [
        {
          name: "search_projects",
          description: "Search projects",
          inputSchema: { type: "object", properties: { city: { type: "string" } } },
        },
      ],
      onText: (d) => deltas.push(d),
    });

    expect(deltas).toEqual(["Let me check ", "that."]);
    expect(first.stopReason).toBe("tool_use");
    expect(first.content).toEqual([
      { type: "text", text: "Let me check that." },
      { type: "tool_use", id: "gemini_call_1", name: "search_projects", input: { city: "Pune" } },
    ]);
    expect(first.usage).toEqual({
      inputTokens: 120,
      outputTokens: 15,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });

    const second = await model.generate({
      system: "Be helpful.",
      messages: [
        { role: "user", content: [{ type: "text", text: "Flats in Pune?" }] },
        { role: "assistant", content: first.content, raw: first.raw },
        {
          role: "user",
          content: [{ type: "tool_result", toolUseId: "gemini_call_1", content: '{"count":2}' }],
        },
      ],
      tools: [],
    });

    expect(second.stopReason).toBe("end_turn");
    expect(second.content).toEqual([{ type: "text", text: "Found 2 projects in Pune." }]);

    const secondReqBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(secondReqBody.contents[2]).toEqual({
      role: "user",
      parts: [{ functionResponse: { name: "search_projects", response: { count: 2 } } }],
    });
  });

  it("maps 401/429/400 responses to ModelError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response("unauthorized", { status: 401 })),
    );
    const model = createGeminiModel({
      apiKey: "bad-key",
      model: "gemini-2.5-flash",
      maxTokens: 1024,
      effort: "low",
    });
    await expect(
      model.generate({
        system: "sys",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
        tools: [],
      }),
    ).rejects.toMatchObject({
      name: "ModelError",
      code: "UNAVAILABLE",
    } satisfies Partial<ModelError>);
  });

  it("keeps Google's reason when a model is retired, and the default is a current model", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 404,
              message: "This model models/gemini-2.5-flash is no longer available to new users.",
            },
          }),
          { status: 404 },
        ),
      ),
    );
    const model = createGeminiModel({
      apiKey: "test-gemini-key",
      model: "gemini-2.5-flash",
      maxTokens: 1024,
      effort: "low",
    });
    await expect(
      model.generate({
        system: "sys",
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
        tools: [],
      }),
    ).rejects.toMatchObject({
      code: "UNAVAILABLE",
      message: expect.stringMatching(/no longer available/),
    });
    expect(DEFAULT_GEMINI_MODEL).not.toBe("gemini-2.5-flash");
    // The default has a real price, not the "unknown model" worst case.
    const paise = estimateCostPaise(
      `gemini:${DEFAULT_GEMINI_MODEL}`,
      { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      85,
    );
    expect(paise).toBe(2550n); // $0.30 * 85 * 100
  });

  it("sends each tool call's thought signature back on the next request (Gemini 3+)", async () => {
    const sse = (chunk: unknown) =>
      new Response(`data: ${JSON.stringify(chunk)}\n\n`, { status: 200 });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        sse({
          candidates: [
            {
              content: {
                parts: [
                  {
                    functionCall: { name: "search_projects", args: { city: "Pune" } },
                    thoughtSignature: "sig-abc",
                  },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(sse({ candidates: [{ content: { parts: [{ text: "Done." }] } }] }));
    vi.stubGlobal("fetch", fetchMock);
    const model = createGeminiModel({
      apiKey: "test-gemini-key",
      model: DEFAULT_GEMINI_MODEL,
      maxTokens: 1024,
      effort: "low",
    });
    const first = await model.generate({
      system: "sys",
      messages: [{ role: "user", content: [{ type: "text", text: "Pune?" }] }],
      tools: [],
    });
    const call = first.content.find((b) => b.type === "tool_use");
    expect(call).toMatchObject({ signature: "sig-abc" });
    // Stored without the raw reply (as the voice text mode does): the signature still goes back.
    await model.generate({
      system: "sys",
      messages: [
        { role: "user", content: [{ type: "text", text: "Pune?" }] },
        { role: "assistant", content: first.content },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              toolUseId: call!.type === "tool_use" ? call!.id : "",
              content: "{}",
            },
          ],
        },
      ],
      tools: [],
    });
    const body = JSON.parse(fetchMock.mock.calls[1]![1].body as string) as {
      contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
    };
    expect(body.contents[1]!.parts[0]!.thoughtSignature).toBe("sig-abc");
  });
});
