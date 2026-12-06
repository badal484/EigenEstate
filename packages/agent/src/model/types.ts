/**
 * Provider-neutral model interface. The runtime speaks only these types; each provider
 * (Anthropic today; others later) maps them to its own API.
 */

export interface TextBlock {
  type: "text";
  text: string;
}
export interface ToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: unknown;
  /**
   * The provider's opaque token for this call (Gemini's "thought signature"). Gemini 3 and later
   * refuse the next request if it is not sent back with the call, so it travels with the block.
   */
  signature?: string;
}
export interface ToolResultBlock {
  type: "tool_result";
  toolUseId: string;
  /** JSON text of the tool result. */
  content: string;
  isError?: boolean;
}

export type ChatMessage =
  | { role: "user"; content: Array<TextBlock | ToolResultBlock> }
  | {
      role: "assistant";
      content: Array<TextBlock | ToolUseBlock>;
      /** The provider's own content blocks (e.g. thinking), sent back unchanged in the tool loop. */
      raw?: unknown;
    }
  /** An operator note from our own code (for example a grounding correction). Never customer text. */
  | { role: "system_note"; text: string };

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the input. */
  inputSchema: Record<string, unknown>;
}

export interface ModelRequest {
  system: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
  maxTokens?: number;
  /** Called with text as it is generated (used only for logging/progress; replies are sent after checks). */
  onText?: (delta: string) => void;
  signal?: AbortSignal;
}

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ModelResponse {
  content: Array<TextBlock | ToolUseBlock>;
  stopReason: "end_turn" | "tool_use" | "max_tokens" | "refusal" | "other";
  usage: ModelUsage;
  /** The model that actually answered (a server-side fallback may answer instead). */
  model: string;
  /** The provider's own content blocks, to send back unchanged with the next request. */
  raw?: unknown;
}

export interface ModelAdapter {
  /** Provider and model name, e.g. "anthropic:claude-opus-5-5" or "fake:rules". */
  readonly name: string;
  generate(request: ModelRequest): Promise<ModelResponse>;
}

/** The model could not be reached or refused; the runtime falls back to a safe reply. */
export class ModelError extends Error {
  constructor(
    readonly code: "UNAVAILABLE" | "REFUSED" | "TRUNCATED" | "INVALID",
    message: string,
  ) {
    super(message);
    this.name = "ModelError";
  }
}

export const emptyUsage = (): ModelUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

export function addUsage(a: ModelUsage, b: ModelUsage): ModelUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
  };
}

export function textOf(content: ReadonlyArray<TextBlock | ToolUseBlock>): string {
  return content
    .filter((b): b is TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}
