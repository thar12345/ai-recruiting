const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export type ScopedId =
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "invalid" }>
  | Readonly<{ kind: "valid"; value: string }>;
export function parseScopedId(value: string | string[] | undefined): ScopedId {
  if (value === undefined) return Object.freeze({ kind: "absent" as const });
  if (typeof value !== "string" || !uuidPattern.test(value))
    return Object.freeze({ kind: "invalid" as const });
  return Object.freeze({ kind: "valid" as const, value: value.toLowerCase() });
}
