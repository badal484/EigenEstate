import {
  type ChatMessage,
  FILLER_AFTER_MS,
  fill,
  type ModelAdapter,
  ModelError,
  type ModelResponse,
  pickFiller,
  splitSentences,
  type TextBlock,
  type ToolResultBlock,
  type ToolUseBlock,
} from "@eigen/agent";
import type { FastifyInstance } from "fastify";

/**
 * Text mode of "Talk to the advisor": the same call protocol as the Python voice agent
 * (apps/voice-agent), spoken over the same internal HTTP endpoints, with typed text in place
 * of speech. Used when LiveKit or speech keys are missing, and by the browser tests. It holds
 * no business rules of its own: tools, grounding, transcript, language and handover all run
 * in the voice gateway (ADR 0034).
 */

const MAX_TOOL_ROUNDS = 6;

export interface StartInfo {
  callId: string;
  callToken: string;
  locale: string;
  system: string;
  correction: string;
  opening: string;
  tools: Array<{ name: string; description: string; inputSchema: Record<string, unknown> }>;
  model: { provider: "anthropic" | "gemini" | "fake"; name: string; maxTokens: number };
  phrases: Record<string, Record<string, string>>;
  fillers: Record<string, string[]>;
  /** v26+: named transfer lines from the gateway; the model hears them (ADR 0098). */
  honestHandover?: boolean;
}

export interface TextLine {
  speaker: "AGENT" | "SYSTEM";
  text: string;
  kind: "SPEECH" | "FILLER" | "PHRASE";
}

export interface TextTurnResult {
  lines: TextLine[];
  tools: Array<{ name: string; ok: boolean; ms: number }>;
  grounding: "NOT_NEEDED" | "PASSED" | "PASSED_ON_RETRY" | "FAILED";
  checkMs: number[];
  ended: boolean;
  handover: string | null;
  totalMs: number;
}

interface State {
  start: StartInfo;
  messages: ChatMessage[];
  lastFiller: string | null;
  /** A waiting line at most once per turn and never in two turns in a row (same as Python). */
  fillerLastTurn: boolean;
  locale: string;
  touchedAt: number;
}

/** Test conversations only: kept in memory for an hour (they are never saved to the CRM). */
const states = new Map<string, State>();
const TTL_MS = 60 * 60_000;
function sweep() {
  const now = Date.now();
  for (const [k, v] of states) if (now - v.touchedAt > TTL_MS) states.delete(k);
}

export function createTextAgent(app: FastifyInstance, serviceToken: string, model: ModelAdapter) {
  async function call<T>(path: string, body: unknown, callToken?: string): Promise<T> {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/internal/voice${path}`,
      headers: {
        "x-advisor-service-token": serviceToken,
        ...(callToken ? { "x-call-token": callToken } : {}),
        "content-type": "application/json",
      },
      payload: JSON.stringify(body ?? {}),
    });
    if (res.statusCode >= 400) {
      throw new Error(
        `voice gateway ${path} answered ${res.statusCode}: ${res.body.slice(0, 300)}`,
      );
    }
    return res.json() as T;
  }

  const phrase = (s: State, key: string) =>
    s.start.phrases[s.locale]?.[key] ?? s.start.phrases.en?.[key] ?? "";

  async function say(
    s: State,
    text: string,
    lines: TextLine[],
    kind: TextLine["kind"],
    extra: Record<string, unknown> = {},
  ) {
    lines.push({ speaker: "AGENT", text, kind });
    await call(
      `/calls/${s.start.callId}/agent`,
      { text, locale: s.locale, ...extra },
      s.start.callToken,
    );
  }

  return {
    /** Starts the agent on a created test call; returns the opening line. */
    async begin(callId: string): Promise<{ opening: string; locale: string }> {
      sweep();
      const start = await call<StartInfo>(`/calls/${callId}/start`, {});
      const s: State = {
        start,
        messages: [],
        lastFiller: null,
        fillerLastTurn: false,
        locale: start.locale,
        touchedAt: Date.now(),
      };
      states.set(callId, s);
      await say(s, start.opening, [], "PHRASE");
      return { opening: start.opening, locale: start.locale };
    },

    has(callId: string) {
      return states.has(callId);
    },

    /** One caller line, start to finish. */
    async turn(callId: string, text: string): Promise<TextTurnResult> {
      const s = states.get(callId);
      if (!s) throw new Error("not started");
      s.touchedAt = Date.now();
      const t0 = performance.now();
      const lines: TextLine[] = [];
      const fillerAllowed = !s.fillerLastTurn;
      s.fillerLastTurn = false;
      const tools: TextTurnResult["tools"] = [];
      const checkMs: number[] = [];
      const caller = await call<{
        locale: string;
        action:
          | "RESPOND"
          | "SAY"
          | "HOLD"
          | "SCREENED"
          | "HANDOVER"
          | "END_DONT_CALL"
          | "END_VOICEMAIL"
          | "END";
        reason: string | null;
        sayFirst: string[];
        modelMessage: string;
      }>(`/calls/${callId}/caller`, { text, sttFinalMs: 0, locale: null }, s.start.callToken);
      s.locale = caller.locale;
      for (const line of caller.sayFirst) await say(s, line, lines, "PHRASE");
      const result = (
        grounding: TextTurnResult["grounding"],
        ended = false,
        handover: string | null = null,
      ): TextTurnResult => ({
        lines,
        tools,
        grounding,
        checkMs,
        ended,
        handover,
        totalMs: Math.round(performance.now() - t0),
      });

      if (caller.action === "END_VOICEMAIL") {
        // An answering machine or call screener unavailable: hang up without a word.
        await this.end(callId, "NO_ANSWER", caller.reason ?? "VOICEMAIL");
        return result("NOT_NEEDED", true);
      }
      if (caller.action === "HOLD" || caller.action === "SCREENED") {
        // Screener answered or is still holding: intro (if SCREENED) was already spoken above.
        return result("NOT_NEEDED");
      }
      if (caller.action === "END") {
        // The polite goodbye (sayFirst) was said above; the call ends (an abusive caller).
        await this.end(callId, "COMPLETED", caller.reason ?? "ENDED");
        return result("NOT_NEEDED", true);
      }
      if (caller.action === "END_DONT_CALL") {
        await say(s, phrase(s, "dontCallConfirm"), lines, "PHRASE");
        await this.end(callId);
        return result("NOT_NEEDED", true);
      }
      if (caller.action === "HANDOVER") {
        if (s.start.honestHandover) {
          // The model answers what comes next, so it must know what was asked.
          s.messages.push({ role: "user", content: [{ type: "text", text: caller.modelMessage }] });
        }
        return result(
          "NOT_NEEDED",
          false,
          await this.handover(s, caller.reason ?? "CUSTOMER_ASKED", lines),
        );
      }

      if (caller.action === "SAY") {
        // A fixed line only (the lead line after "yes, speaking"): the model hears both sides.
        s.messages.push({ role: "user", content: [{ type: "text", text: caller.modelMessage }] });
        s.messages.push({
          role: "assistant",
          content: [{ type: "text", text: caller.sayFirst.join(" ") }],
        });
        return result("NOT_NEEDED");
      }

      s.messages.push({ role: "user", content: [{ type: "text", text: caller.modelMessage }] });
      let grounding: TextTurnResult["grounding"] = "NOT_NEEDED";
      let retried = false;
      // Sentences already said in this turn: after a lookup the model often starts its next
      // round with the sentence it said before the lookup (the voice agent skips it too).
      const saidBefore = new Set<string>();
      const keyOf = (sentence: string) =>
        sentence
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, " ")
          .trim();
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const started = performance.now();
        let response: ModelResponse;
        try {
          response = await model.generate({
            system: s.start.system,
            messages: s.messages,
            tools: s.start.tools,
            maxTokens: s.start.model.maxTokens,
          });
        } catch (error) {
          if (!(error instanceof ModelError)) throw error;
          // The model is down or refused: say the fixed fallback line, as a real call would,
          // instead of failing the whole turn. The reason goes to the log, not to the caller.
          app.log.warn({ callId, code: error.code, reason: error.message }, "voice model failed");
          await say(s, phrase(s, "fallback"), lines, "PHRASE");
          s.messages.push({
            role: "assistant",
            content: [{ type: "text", text: phrase(s, "fallback") }],
          });
          return result(grounding);
        }
        const firstTokenMs = Math.round(performance.now() - started);
        const textOut = response.content
          .filter((b): b is TextBlock => b.type === "text")
          .map((b) => b.text)
          .join(" ")
          .trim();
        const uses = response.content.filter((b): b is ToolUseBlock => b.type === "tool_use");

        // Each sentence is checked before it is "spoken".
        const sentences = splitSentences(textOut.replace(/\[UNSURE\]\s*/g, ""));
        const spoken: string[] = [];
        let failed: string[] | null = null;
        for (const sentence of sentences) {
          if (saidBefore.has(keyOf(sentence))) continue;
          const report = await call<{ ok: boolean; misses: Array<{ text: string }>; ms: number }>(
            `/calls/${callId}/check`,
            { text: sentence, retried },
            s.start.callToken,
          );
          checkMs.push(report.ms);
          if (!report.ok) {
            failed = report.misses.map((m) => m.text);
            break;
          }
          spoken.push(sentence);
          saidBefore.add(keyOf(sentence));
          await say(s, sentence, lines, "SPEECH", {
            grounding: retried ? "PASSED_ON_RETRY" : "PASSED",
            metrics: {
              llmFirstTokenMs: firstTokenMs,
              groundingMs: Math.round(report.ms),
              totalMs: Math.round(performance.now() - t0),
            },
            usage:
              spoken.length === 1
                ? {
                    model: response.model,
                    inputTokens: response.usage.inputTokens,
                    outputTokens: response.usage.outputTokens,
                  }
                : null,
          });
          grounding = retried ? "PASSED_ON_RETRY" : "PASSED";
        }
        if (failed) {
          if (!retried) {
            // Regenerate once with the correction note; what was already said stays said.
            retried = true;
            s.messages.push({ role: "assistant", content: response.content });
            s.messages.push({
              role: "user",
              content: [
                ...uses.map((u): ToolResultBlock => ({
                  type: "tool_result",
                  toolUseId: u.id,
                  content: '{"skipped":true}',
                })),
                { type: "text", text: fill(s.start.correction, { misses: failed.join(", ") }) },
              ],
            });
            round -= 1;
            continue;
          }
          grounding = "FAILED";
          await say(s, phrase(s, "fallback"), lines, "PHRASE", {
            grounding: "FAILED",
            misses: failed,
          });
          s.messages.push({
            role: "assistant",
            content: [{ type: "text", text: phrase(s, "fallback") }],
          });
          return result(grounding);
        }
        s.messages.push({ role: "assistant", content: response.content });
        if (!uses.length) break;

        const results: ToolResultBlock[] = [];
        let handover: string | null = null;
        for (const u of uses) {
          const toolStarted = performance.now();
          const out = await call<{
            ok: boolean;
            result: unknown;
            handover: { reason: string } | null;
            ms: number;
          }>(
            `/calls/${callId}/tools/${u.name}`,
            { input: u.input ?? {}, locale: s.locale },
            s.start.callToken,
          );
          if (
            fillerAllowed &&
            !s.fillerLastTurn &&
            performance.now() - toolStarted > FILLER_AFTER_MS
          ) {
            const filler = pickFiller(
              s.start.fillers[s.locale] ?? s.start.fillers.en ?? [],
              s.lastFiller,
            );
            if (filler) {
              s.lastFiller = filler;
              s.fillerLastTurn = true;
              lines.push({ speaker: "AGENT", text: filler, kind: "FILLER" });
            }
          }
          tools.push({ name: u.name, ok: out.ok, ms: out.ms });
          results.push({
            type: "tool_result",
            toolUseId: u.id,
            content: JSON.stringify(out.result),
            ...(out.ok ? {} : { isError: true }),
          });
          if (out.handover) handover = out.handover.reason;
        }
        s.messages.push({ role: "user", content: results });
        if (handover) {
          return result(
            grounding,
            false,
            await this.handover(s, handover, lines, spoken.length > 0),
          );
        }
        // Same rule as calls: each lookup needs another model round (about a second), so a
        // turn that has said nothing yet says "let me check" now (once, never two turns in a row).
        if (fillerAllowed && !s.fillerLastTurn && !lines.some((l) => l.speaker === "AGENT")) {
          const filler = pickFiller(
            s.start.fillers[s.locale] ?? s.start.fillers.en ?? [],
            s.lastFiller,
          );
          if (filler) {
            s.lastFiller = filler;
            s.fillerLastTurn = true;
            lines.push({ speaker: "AGENT", text: filler, kind: "FILLER" });
          }
        }
      }
      return result(grounding);
    },

    async handover(s: State, reason: string, lines: TextLine[], spoke = false): Promise<string> {
      const honest = Boolean(s.start.honestHandover);
      const t = await call<{
        target: { name: string } | null;
        outsideHours: boolean;
        say?: string | null;
      }>(`/calls/${s.start.callId}/transfer`, { reason, locale: s.locale }, s.start.callToken);
      const heard: string[] = [];
      const speak = async (text: string) => {
        await say(s, text, lines, "PHRASE");
        heard.push(text);
      };
      if (t.target) {
        // Test calls never ring a real person: the transfer is shown, not dialled. v26+: the
        // model already said whom it connects, else the line names the person (ADR 0098).
        if (!(honest && spoke)) await speak(honest && t.say ? t.say : phrase(s, "transferring"));
        const r = await call<{ say?: string | null }>(
          `/calls/${s.start.callId}/transfer/result`,
          { answered: false, locale: s.locale },
          s.start.callToken,
        );
        await speak(honest && r.say ? r.say : phrase(s, "transferFailed"));
      } else {
        await speak(
          phrase(
            s,
            t.outsideHours
              ? "outsideHours"
              : s.start.phrases[s.locale]?.teamCallsBack
                ? "teamCallsBack"
                : "transferFailed",
          ),
        );
      }
      if (honest && heard.length) {
        // The model knows what the caller heard ("couldn't get through to Radhe").
        s.messages.push({ role: "assistant", content: [{ type: "text", text: heard.join(" ") }] });
      }
      await call(`/calls/${s.start.callId}/callback`, { reason }, s.start.callToken);
      return reason;
    },

    async end(
      callId: string,
      status: "COMPLETED" | "NO_ANSWER" = "COMPLETED",
      reason: string | null = null,
    ) {
      const s = states.get(callId);
      if (!s) return;
      states.delete(callId);
      await call(`/calls/${callId}/end`, { status, reason }, s.start.callToken);
    },
  };
}

export type TextAgent = ReturnType<typeof createTextAgent>;
