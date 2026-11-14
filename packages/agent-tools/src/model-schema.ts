import { z } from "zod";

import type { AgentTool } from "./contract.ts";

export type ModelToolSpec = Readonly<{
  description: string;
  name: string;
  parameters: Readonly<Record<string, unknown>>;
}>;

/** The JSON Schema the model sees for a tool's input. */
export function toModelJsonSchema(
  tool: Pick<AgentTool, "input">,
): Readonly<Record<string, unknown>> {
  const schema: Record<string, unknown> = {
    ...z.toJSONSchema(tool.input, { io: "input" }),
  };
  delete schema.$schema;
  return Object.freeze(schema);
}

export function modelToolSpec(
  tool: Pick<AgentTool, "description" | "input" | "name">,
): ModelToolSpec {
  return Object.freeze({
    description: tool.description,
    name: tool.name,
    parameters: toModelJsonSchema(tool),
  });
}

const unsupportedKeywords = Object.freeze([
  "allOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
  "dependentSchemas",
  "dependentRequired",
  "patternProperties",
]);

/** Keys whose values are data or name maps, not schemas to inspect. */
const literalKeys = new Set(["const", "default", "enum", "examples"]);

/**
 * Structural checks for an OpenAI strict-mode function schema. Returns one
 * line per violation; an empty list means the schema is strict-compatible.
 * `anyOf` is supported and stays allowed; the composition keywords zod emits
 * for several `.regex()` calls (`allOf`) or a discriminated union (`oneOf`) are
 * not.
 */
export function strictModelSchemaProblems(
  schema: unknown,
  root: unknown = schema,
): string[] {
  const problems: string[] = [];
  const definitions = (root as { $defs?: Record<string, unknown> }).$defs ?? {};

  const walkMap = (map: unknown, path: string): void => {
    if (map === null || typeof map !== "object") return;
    for (const [name, value] of Object.entries(map)) {
      walk(value, `${path}.${name}`);
    }
  };

  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((entry, index) => walk(entry, `${path}[${String(index)}]`));
      return;
    }
    if (node === null || typeof node !== "object") return;
    const record = node as Record<string, unknown>;

    for (const keyword of unsupportedKeywords) {
      if (keyword in record) {
        problems.push(`${path}: ${keyword} is rejected by strict mode`);
      }
    }
    if (typeof record.properties === "object" && record.properties !== null) {
      const keys = Object.keys(record.properties).sort();
      if (record.additionalProperties !== false) {
        problems.push(`${path}: additionalProperties must be false`);
      }
      const required = Array.isArray(record.required)
        ? [...(record.required as string[])].sort()
        : [];
      if (JSON.stringify(required) !== JSON.stringify(keys)) {
        problems.push(`${path}: required must list every property`);
      }
    }
    if ("uniqueItems" in record) {
      problems.push(`${path}: uniqueItems is rejected by strict mode`);
    }
    if (Array.isArray(record.type) && record.type.includes("array")) {
      problems.push(
        `${path}: a nullable array must be anyOf, not a type array`,
      );
    }
    if (
      Array.isArray(record.type) &&
      record.type.includes("null") &&
      Array.isArray(record.enum) &&
      !record.enum.includes(null)
    ) {
      problems.push(`${path}: a nullable enum must list null`);
    }
    if (
      Array.isArray(record.anyOf) &&
      record.anyOf.some(
        (branch) => (branch as { type?: unknown } | null)?.type === "null",
      )
    ) {
      for (const branch of record.anyOf as readonly {
        minItems?: unknown;
        type?: unknown;
      }[]) {
        if (branch.type === "array" && branch.minItems !== 1) {
          problems.push(`${path}: a nullable array must require one item`);
        }
      }
    }
    if (typeof record.$ref === "string") {
      const name = /^#\/\$defs\/(.+)$/u.exec(record.$ref)?.[1];
      if (name === undefined || !(name in definitions)) {
        problems.push(`${path}: unresolved reference ${record.$ref}`);
      }
    }
    for (const [key, value] of Object.entries(record)) {
      if (literalKeys.has(key)) continue;
      if (key === "properties" || key === "$defs") {
        walkMap(value, `${path}.${key}`);
      } else {
        walk(value, `${path}.${key}`);
      }
    }
  };

  walk(schema, "$");
  return problems;
}
