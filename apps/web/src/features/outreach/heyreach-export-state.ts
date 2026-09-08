import {
  parseHeyReachExportRequest,
  canonicalHeyReachExportRequestV1,
  type HeyReachExportRequest,
} from "@provena/domain";
import type {
  HeyReachExportResult,
  HeyReachExportSkippedMember,
} from "@provena/application";

export type HeyReachExportActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "exported";
      request: HeyReachExportRequest;
      exportId: string;
      rowCount: number;
      skipped: readonly HeyReachExportSkippedMember[];
    }>
  | Readonly<{
      status: "error";
      code:
        | "invalid_request"
        | "export_outcome_unknown"
        | "idempotency_conflict"
        | "role_not_found"
        | "actor_forbidden"
        | "stale_selection"
        | "nothing_to_export"
        | "export_too_large"
        | "precommit_unavailable"
        | "upload_unavailable";
      request: HeyReachExportRequest | null;
      skipped: readonly HeyReachExportSkippedMember[];
    }>;

/** This conservative continuation never authorizes work. A caller can request
 * an ordinary replay without it, but the controlled UI must retain it whenever
 * it cannot prove its previous invocation failed before metadata commit. */
export function previousUnknownHeyReachRequest(
  value: unknown,
): HeyReachExportRequest | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const row = Object.fromEntries(Object.entries(value));
  return row.status === "error" && row.code === "export_outcome_unknown"
    ? parseHeyReachExportRequest(row.request)
    : null;
}
export function sameHeyReachActionRequest(
  a: HeyReachExportRequest,
  b: HeyReachExportRequest,
) {
  return (
    a.idempotencyKey === b.idempotencyKey &&
    canonicalHeyReachExportRequestV1(a) === canonicalHeyReachExportRequestV1(b)
  );
}
export function heyReachExportActionResult(
  result: HeyReachExportResult,
  prior: HeyReachExportRequest | null,
): HeyReachExportActionState {
  if (result.outcome === "created" || result.outcome === "replayed")
    return {
      status: "exported",
      request: result.request,
      exportId: result.receipt.exportId,
      rowCount: result.receipt.rowCount,
      skipped: result.outcome === "created" ? result.skipped : [],
    };
  // Only a committed replay can settle a prior unknown. Current actor/input,
  // eligibility and no-work observations cannot prove an earlier rollback.
  if (prior !== null)
    return {
      status: "error",
      code: "export_outcome_unknown",
      request: prior,
      skipped: [],
    };
  return {
    status: "error",
    code: result.outcome,
    request: result.request,
    skipped: result.outcome === "nothing_to_export" ? result.skipped : [],
  };
}
