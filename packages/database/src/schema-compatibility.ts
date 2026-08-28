export const MIN_SCHEMA_REVISION = "20260827114317" as const;
export const MAX_SCHEMA_REVISION = "20260827114317" as const;

export type SchemaCompatibility =
  | { readonly revision: string; readonly status: "compatible" }
  | { readonly status: "incompatible" };

const revisionPattern = /^\d{14}$/u;

/**
 * Compare the database's protected revision with the inclusive range compiled
 * into the current deployable. This function performs no I/O.
 */
export function evaluateSchemaCompatibility(
  revision: string | null,
): SchemaCompatibility {
  if (
    revision === null ||
    !revisionPattern.test(revision) ||
    revision < MIN_SCHEMA_REVISION ||
    revision > MAX_SCHEMA_REVISION
  ) {
    return Object.freeze({ status: "incompatible" });
  }

  return Object.freeze({ revision, status: "compatible" });
}
