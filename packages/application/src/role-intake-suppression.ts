/**
 * A1 may expose a do-not-contact upload only after Engineer B publishes the
 * transaction-callable B-A1-SUPPRESSION contract. This interim boundary takes
 * only an upload-presence flag: CSV bytes and contact identifiers cannot enter
 * or be retained by the unavailable dependency seam.
 */

export type RoleIntakeSuppressionUnavailable = Readonly<{
  code: "role_intake_suppression_unavailable";
  kind: "unavailable";
}>;

export type RoleIntakeSuppressionRequestInvalid = Readonly<{
  code: "role_intake_suppression_request_invalid";
  kind: "validation";
}>;

export type RoleIntakeSuppressionReadinessResult =
  | Readonly<{ ok: true; outcome: "not_requested" }>
  | Readonly<{
      error:
        RoleIntakeSuppressionRequestInvalid | RoleIntakeSuppressionUnavailable;
      ok: false;
    }>;

const unavailable = Object.freeze({
  code: "role_intake_suppression_unavailable",
  kind: "unavailable",
} as const satisfies RoleIntakeSuppressionUnavailable);

const invalidRequest = Object.freeze({
  code: "role_intake_suppression_request_invalid",
  kind: "validation",
} as const satisfies RoleIntakeSuppressionRequestInvalid);

/**
 * Fail closed while the canonical atomic suppression dependency is absent.
 * `false` preserves the existing no-upload Role path. A requested upload is
 * refused before parsing, fetching, or any business write can be attempted.
 */
export function assessRoleIntakeSuppressionReadiness(
  hasUpload: unknown,
): RoleIntakeSuppressionReadinessResult {
  if (typeof hasUpload !== "boolean") {
    return Object.freeze({ error: invalidRequest, ok: false });
  }

  if (hasUpload) {
    return Object.freeze({ error: unavailable, ok: false });
  }

  return Object.freeze({ ok: true, outcome: "not_requested" });
}
