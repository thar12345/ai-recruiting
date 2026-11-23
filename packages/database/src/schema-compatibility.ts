export const MIN_SCHEMA_REVISION = "20260828111059" as const;
export const MAX_SCHEMA_REVISION = "20261122200259" as const;
export const MINIMUM_RUNTIME_SCHEMA_REVISION = "20261117030958" as const;
export const WEB_MIN_SCHEMA_REVISION = "20261122180000" as const;
export const WORKER_MIN_SCHEMA_REVISION = "20261122200259" as const;

export interface DatabaseSchemaState {
  readonly currentRevision: string | null;
  readonly minimumRuntimeRevision: string | null;
}

export type SchemaCompatibility =
  | {
      readonly currentRevision: string;
      readonly minimumRuntimeRevision: string;
      readonly status: "compatible";
    }
  | { readonly status: "incompatible" };

const revisionPattern = /^\d{14}$/u;

/**
 * Determine whether the database and application compatibility windows
 * overlap. This function performs no I/O.
 */
export function evaluateSchemaCompatibility(
  state: DatabaseSchemaState,
  runtimeMinimumRevision: string = MIN_SCHEMA_REVISION,
): SchemaCompatibility {
  const { currentRevision, minimumRuntimeRevision } = state;
  if (
    currentRevision === null ||
    minimumRuntimeRevision === null ||
    !revisionPattern.test(currentRevision) ||
    !revisionPattern.test(minimumRuntimeRevision) ||
    minimumRuntimeRevision > currentRevision ||
    !revisionPattern.test(runtimeMinimumRevision) ||
    runtimeMinimumRevision > currentRevision ||
    MAX_SCHEMA_REVISION < minimumRuntimeRevision
  ) {
    return Object.freeze({ status: "incompatible" });
  }

  return Object.freeze({
    currentRevision,
    minimumRuntimeRevision,
    status: "compatible",
  });
}
