import Anthropic from "@anthropic-ai/sdk";
import {
  type ChatMessage,
  type ModelAdapter,
  ModelError,
  type ModelRequest,
  type ModelResponse,
  type TextBlock,
  type ToolUseBlock,
} from "./types.ts";

export interface AnthropicOptions {
  apiKey?: string;
  model: string;
  maxTokens: number;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  timeoutMs?: number;
}

type BetaParam = Anthropic.Beta.Messages.BetaMessageParam;

function toAnthropic(messages: readonly ChatMessage[]): BetaParam[] {
  return messages.map((m): BetaParam => {
    if (m.role === "system_note") return { role: "system", content: m.text };
    if (m.role === "assistant") {
      if (m.raw) {
        return {
          role: "assistant",
          content: m.raw as Anthropic.Beta.Messages.BetaContentBlockParam[],
        };
      }
      return {
        role: "assistant",
        content: m.content.map((b) =>
          b.type === "text"
            ? { type: "text" as const, text: b.text }
            : { type: "tool_use" as const, id: b.id, name: b.name, input: b.input },
        ),
      };
    }
    return {
      role: "user",
      content: m.content.map((b) =>
        b.type === "text"
          ? { type: "text" as const, text: b.text }
          : {
              type: "tool_result" as const,
              tool_use_id: b.toolUseId,
              content: b.content,
              ...(b.isError ? { is_error: true } : {}),
            },
      ),
    };
  });
}

/**
 * Claude through the official SDK: streaming, tool calling, prompt caching of the (stable)
 * system prompt and tool list, and server-side fallback when a request is declined.
 */
export function createAnthropicModel(options: AnthropicOptions): ModelAdapter {
  const client = new Anthropic({
    ...(options.apiKey ? { apiKey: options.apiKey } : {}),
    timeout: options.timeoutMs ?? 60_000,
    maxRetries: 2,
  });
  return {
    name: `anthropic:${options.model}`,
    async generate(request: ModelRequest): Promise<ModelResponse> {
      let parseRetries = 0;
      for (;;) {
        try {
          const stream = client.beta.messages.stream(
            {
              model: options.model,
              max_tokens: request.maxTokens ?? options.maxTokens,
              system: [
                { type: "text", text: request.system, cache_control: { type: "ephemeral" } },
              ],
              tools: request.tools.map((t) => ({
                name: t.name,
                description: t.description,
                input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
                eager_input_streaming: true,
              })),
              messages: toAnthropic(request.messages),
              output_config: { effort: options.effort },
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
            },
            { signal: request.signal },
          );
          if (request.onText) stream.on("text", request.onText);
          const message = await stream.finalMessage();
          const content: Array<TextBlock | ToolUseBlock> = [];
          for (const block of message.content) {
            if (block.type === "text") content.push({ type: "text", text: block.text });
            else if (block.type === "tool_use") {
              content.push({
                type: "tool_use",
                id: block.id,
                name: block.name,
                input: block.input,
              });
            }
          }
          const stop = message.stop_reason;
          return {
            content,
            raw: message.content,
            model: message.model,
            stopReason:
              stop === "end_turn" ||
              stop === "tool_use" ||
              stop === "max_tokens" ||
              stop === "refusal"
                ? stop
                : "other",
            usage: {
              inputTokens: message.usage.input_tokens,
              outputTokens: message.usage.output_tokens,
              cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
              cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
            },
          };
        } catch (error) {
          if (error instanceof Anthropic.AuthenticationError) {
            throw new ModelError("UNAVAILABLE", "model authentication failed");
          }
          if (error instanceof Anthropic.RateLimitError) {
            throw new ModelError("UNAVAILABLE", "model rate limited");
          }
          if (error instanceof Anthropic.BadRequestError) {
            throw new ModelError("INVALID", `model rejected the request: ${error.message}`);
          }
          if (error instanceof Anthropic.APIError) {
            throw new ModelError("UNAVAILABLE", `model error ${error.status ?? ""}`.trim());
          }
          // A tool input that could not be parsed, or a dropped connection: try the turn again.
          if (parseRetries++ < 2) continue;
          throw new ModelError(
            "UNAVAILABLE",
            error instanceof Error ? error.message : "model error",
          );
        }
      }
    },
  };
}
