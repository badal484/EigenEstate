import { z } from "zod";
import type { RegisteredRoute } from "./router.ts";

type Json = Record<string, unknown>;

function toJson(schema: z.ZodType, io: "input" | "output"): Json {
  try {
    const out = z.toJSONSchema(schema, {
      io,
      unrepresentable: "any",
      target: "openapi-3.0",
    }) as Json;
    delete out.$schema;
    return out;
  } catch {
    return {};
  }
}

/** Path parameters or query fields as OpenAPI parameters. */
function parameters(schema: z.ZodType | undefined, where: "path" | "query"): Json[] {
  if (!schema) return [];
  const json = toJson(schema, "input");
  const props = (json.properties ?? {}) as Record<string, Json>;
  const required = new Set((json.required as string[] | undefined) ?? []);
  return Object.entries(props).map(([name, s]) => ({
    name,
    in: where,
    required: where === "path" || required.has(name),
    schema: s,
    ...(typeof s.description === "string" ? { description: s.description } : {}),
  }));
}

/** The OpenAPI 3 document of every documented route (shown at /api/docs in development). */
export function openApiDocument(routes: RegisteredRoute[], version: string): Json {
  const paths: Record<string, Record<string, Json>> = {};
  for (const r of routes) {
    const s = r.schema;
    if (s?.hide) continue;
    const path = r.url.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
    const responses: Record<string, Json> = {};
    for (const [code, schema] of Object.entries(s?.response ?? {})) {
      responses[code] = {
        description: "Default Response",
        content: { "application/json": { schema: toJson(schema, "output") } },
      };
    }
    if (!Object.keys(responses).length) responses["200"] = { description: "Default Response" };
    const op: Json = {
      ...(s?.tags ? { tags: s.tags } : {}),
      ...(s?.summary ? { summary: s.summary } : {}),
      ...(s?.description ? { description: s.description } : {}),
      parameters: [...parameters(s?.params, "path"), ...parameters(s?.querystring, "query")],
      responses,
    };
    if (s?.body) {
      op.requestBody = {
        required: true,
        content: { "application/json": { schema: toJson(s.body, "input") } },
      };
    } else if (s?.consumes?.length) {
      op.requestBody = { content: Object.fromEntries(s.consumes.map((c) => [c, {}])) };
    }
    (paths[path] ??= {})[r.method.toLowerCase()] = op;
  }
  return {
    openapi: "3.0.3",
    info: { title: "Eigen Estate API", version },
    servers: [],
    paths,
  };
}
