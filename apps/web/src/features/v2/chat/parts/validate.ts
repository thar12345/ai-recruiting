import { isV2ChatPartKind, type V2ChatPartKind } from "./kinds";
import { v2ChatPartSchemas, type V2ChatPartData } from "./part-schemas";
import type { V2ChatStoredPart } from "./message";

export type V2ResolvedPart =
  | Readonly<{
      status: "ok";
      kind: V2ChatPartKind;
      data: V2ChatPartData<V2ChatPartKind>;
    }>
  | Readonly<{ status: "unsupported" }>;

const unsupported: V2ResolvedPart = { status: "unsupported" };

function resolveKind<K extends V2ChatPartKind>(
  kind: K,
  data: unknown,
): V2ResolvedPart {
  const result = v2ChatPartSchemas[kind].safeParse(data);

  return result.success
    ? { status: "ok", kind, data: result.data }
    : unsupported;
}

/**
 * Checks a stored part against its kind's schema. An unknown kind and a payload
 * that fails the schema both give `unsupported`; neither is logged or returned.
 */
export function resolveV2ChatPart(part: V2ChatStoredPart): V2ResolvedPart {
  return isV2ChatPartKind(part.kind)
    ? resolveKind(part.kind, part.data)
    : unsupported;
}
