import {
  type ChatMessage,
  type ModelAdapter,
  ModelError,
  type ModelRequest,
  type ModelResponse,
  type TextBlock,
  type ToolUseBlock,
} from "./types.ts";

export interface GeminiOptions {
  apiKey?: string;
  model: string;
  maxTokens: number;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  timeoutMs?: number;
  baseUrl?: string;
}

/**
 * Google stopped offering gemini-2.5-flash to new users (its API answers 404 "no longer available
 * to new users"); its error names gemini-3.5-flash-lite as the replacement, which is fast enough
 * for voice and has a published price (see pricing.ts).
 */
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    id?: string;
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    id?: string;
    name: string;
    response: Record<string, unknown>;
  };
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

function parseToolResultPayload(content: string, isError?: boolean): Record<string, unknown> {
  if (isError) return { error: content };
  try {
    const parsed: unknown = JSON.parse(content);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { result: parsed };
  } catch {
    return { result: content };
  }
}

function toGeminiContents(messages: readonly ChatMessage[]): GeminiContent[] {
  const toolNameById = new Map<string, string>();
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const b of m.content) {
      if (b.type === "tool_use") toolNameById.set(b.id, b.name);
    }
  }

  return messages.map((m): GeminiContent => {
    if (m.role === "system_note") {
      return { role: "user", parts: [{ text: `[System note: ${m.text}]` }] };
    }
    if (m.role === "assistant") {
      if (m.raw) {
        return { role: "model", parts: m.raw as GeminiPart[] };
      }
      return {
        role: "model",
        parts: m.content.map((b): GeminiPart =>
          b.type === "text"
            ? { text: b.text }
            : {
                functionCall: {
                  name: b.name,
                  args:
                    b.input !== null && typeof b.input === "object" && !Array.isArray(b.input)
                      ? (b.input as Record<string, unknown>)
                      : {},
                },
                ...(b.signature ? { thoughtSignature: b.signature } : {}),
              },
        ),
      };
    }
    return {
      role: "user",
      parts: m.content.map((b): GeminiPart =>
        b.type === "text"
          ? { text: b.text }
          : {
              functionResponse: {
                name: toolNameById.get(b.toolUseId) ?? b.toolUseId,
                response: parseToolResultPayload(b.content, b.isError),
              },
            },
      ),
    };
  });
}

/** The "message" of a Gemini error body, cut short; never the request or the key. */
function errorMessage(body: string): string {
  try {
    const message = (JSON.parse(body) as { error?: { message?: unknown } }).error?.message;
    return typeof message === "string" ? message.slice(0, 300) : "";
  } catch {
    return "";
  }
}

function thinkingBudgetFor(model: string, effort: GeminiOptions["effort"]): number | undefined {
  if (!/^gemini-(2\.5|3)/.test(model)) return undefined;
  switch (effort) {
    case "low":
      return 1024;
    case "medium":
      return 4096;
    case "high":
    case "xhigh":
    case "max":
      return 8192;
  }
}

function mapStopReason(
  finishReason: string | undefined,
  hasToolCalls: boolean,
): ModelResponse["stopReason"] {
  if (hasToolCalls) return "tool_use";
  switch (finishReason) {
    case "STOP":
      return "end_turn";
    case "MAX_TOKENS":
      return "max_tokens";
    case "SAFETY":
    case "RECITATION":
    case "BLOCKLIST":
    case "PROHIBITED_CONTENT":
    case "SPII":
      return "refusal";
    default:
      return "other";
  }
}

interface GeminiChunk {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    cachedContentTokenCount?: number;
  };
  modelVersion?: string;
}

/**
 * Gemini through the official Generative Language REST API (SSE streaming + function calling).
 */
export function createGeminiModel(options: GeminiOptions): ModelAdapter {
  const apiKey = options.apiKey?.trim() ?? "";
  const baseUrl = (options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta").replace(
    /\/+$/,
    "",
  );
  const timeoutMs = options.timeoutMs ?? 60_000;

  return {
    name: `gemini:${options.model}`,
    async generate(request: ModelRequest): Promise<ModelResponse> {
      if (!apiKey) {
        throw new ModelError("UNAVAILABLE", "model authentication failed: missing GEMINI_API_KEY");
      }

      const thinkingBudget = thinkingBudgetFor(options.model, options.effort);
      const body: Record<string, unknown> = {
        systemInstruction: { parts: [{ text: request.system }] },
        contents: toGeminiContents(request.messages),
        generationConfig: {
          maxOutputTokens: request.maxTokens ?? options.maxTokens,
          ...(thinkingBudget !== undefined ? { thinkingConfig: { thinkingBudget } } : {}),
        },
      };
      if (request.tools.length > 0) {
        body.tools = [
          {
            functionDeclarations: request.tools.map((t) => ({
              name: t.name,
              description: t.description,
              parametersJsonSchema: t.inputSchema,
            })),
          },
        ];
      }

      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new Error("Gemini request timed out")),
        timeoutMs,
      );
      const onExternalAbort = () => controller.abort(request.signal?.reason);
      request.signal?.addEventListener("abort", onExternalAbort, { once: true });

      try {
        const url = `${baseUrl}/models/${encodeURIComponent(options.model)}:streamGenerateContent?alt=sse`;
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (!res.ok) {
          const text = await res.text().catch(() => "");
          if (res.status === 401 || res.status === 403) {
            throw new ModelError("UNAVAILABLE", "model authentication failed");
          }
          if (res.status === 429) {
            throw new ModelError("UNAVAILABLE", "model rate limited");
          }
          if (res.status === 400) {
            throw new ModelError(
              "INVALID",
              `model rejected the request: ${text || res.statusText}`,
            );
          }
          // Keep Google's reason (for example "model ... is no longer available") for the logs.
          const reason = errorMessage(text);
          throw new ModelError(
            "UNAVAILABLE",
            `model error ${res.status}${reason ? `: ${reason}` : ""}`,
          );
        }

        if (!res.body) {
          throw new ModelError("UNAVAILABLE", "model returned an empty stream");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const rawParts: GeminiPart[] = [];
        const content: Array<TextBlock | ToolUseBlock> = [];
        let finishReason: string | undefined;
        let modelVersion = options.model;
        let callSeq = 0;
        const usage = {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        };

        const processLine = (line: string) => {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) return;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === "[DONE]") return;
          const chunk = JSON.parse(payload) as GeminiChunk;
          if (chunk.modelVersion) modelVersion = chunk.modelVersion;
          if (chunk.usageMetadata) {
            usage.inputTokens = chunk.usageMetadata.promptTokenCount ?? usage.inputTokens;
            usage.outputTokens =
              (chunk.usageMetadata.candidatesTokenCount ?? 0) +
                (chunk.usageMetadata.thoughtsTokenCount ?? 0) || usage.outputTokens;
            usage.cacheReadTokens =
              chunk.usageMetadata.cachedContentTokenCount ?? usage.cacheReadTokens;
          }
          const candidate = chunk.candidates?.[0];
          if (!candidate) return;
          if (candidate.finishReason) finishReason = candidate.finishReason;
          for (const part of candidate.content?.parts ?? []) {
            rawParts.push(part);
            if (part.text !== undefined && !part.thought) {
              request.onText?.(part.text);
              const prev = content[content.length - 1];
              if (prev?.type === "text") prev.text += part.text;
              else content.push({ type: "text", text: part.text });
            } else if (part.functionCall) {
              content.push({
                type: "tool_use",
                id: part.functionCall.id || `gemini_call_${++callSeq}`,
                name: part.functionCall.name,
                input: part.functionCall.args ?? {},
                ...(part.thoughtSignature ? { signature: part.thoughtSignature } : {}),
              });
            }
          }
        };

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newlineIdx: number;
          while ((newlineIdx = buffer.indexOf("\n")) !== -1) {
            const line = buffer.slice(0, newlineIdx);
            buffer = buffer.slice(newlineIdx + 1);
            processLine(line);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) processLine(buffer);

        const hasToolCalls = content.some((b) => b.type === "tool_use");
        return {
          content,
          raw: rawParts,
          model: modelVersion,
          stopReason: mapStopReason(finishReason, hasToolCalls),
          usage,
        };
      } catch (error) {
        if (error instanceof ModelError) throw error;
        throw new ModelError("UNAVAILABLE", error instanceof Error ? error.message : "model error");
      } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener("abort", onExternalAbort);
      }
    },
  };
}
