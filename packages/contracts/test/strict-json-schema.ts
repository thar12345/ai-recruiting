/**
 * Structural checks every hand-written OpenAI strict-mode JSON Schema in this
 * package must satisfy, so each contract's pairing test asserts the same rules.
 * Returns one line per violation; an empty list means the schema is strict.
 */
export function strictJsonSchemaProblems(
  schema: unknown,
  root: unknown = schema,
): string[] {
  const problems: string[] = [];
  const definitions = (root as { $defs?: Record<string, unknown> }).$defs ?? {};

  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((entry, index) => walk(entry, `${path}[${index}]`));
      return;
    }
    if (node === null || typeof node !== "object") return;
    const record = node as Record<string, unknown>;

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
      walk(value, `${path}.${key}`);
    }
  };

  walk(schema, "$");
  return problems;
}

/** Every property key a strict object schema declares, sorted. */
export function propertyKeys(schema: unknown): string[] {
  return Object.keys((schema as { properties: object }).properties).sort();
}
