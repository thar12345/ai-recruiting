/**
 * What saving a calibration label tells the Member.
 *
 * It exists apart from `sourcing-calibration-actions.ts` so client components
 * can import the union without dragging that module's `server-only` imports
 * into the browser bundle, following `candidate-decision-action-state.ts`.
 */

export type SourcingCalibrationActionErrorCode =
  | "invalid"
  | "forbidden"
  | "unavailable"
  /** The same request key was reused for different answers. */
  | "conflict"
  | "already_labelled"
  /** The person is suppressed for the Company; nothing was stored. */
  | "suppressed"
  /** The saved profile has been redacted; nothing was stored. */
  | "expired"
  /** The criteria of the sample changed since the card was drawn. */
  | "criteria_changed"
  /** The Role is no longer active or its Role Brain is no longer approved. */
  | "not_labellable";

export type SourcingCalibrationActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: SourcingCalibrationActionErrorCode }>
  | Readonly<{
      status: "success";
      sampleId: string;
      labelCount: number;
    }>;

export const idleSourcingCalibrationActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingCalibrationActionState);

/** The posted form fields, shared by the form and the action's exact-key check. */
export const sourcingCalibrationFieldNames = {
  criterionVerdicts: "criterionVerdicts",
  idempotencyKey: "idempotencyKey",
  note: "note",
  overallWouldApprove: "overallWouldApprove",
  roleId: "roleId",
  sampleId: "sampleId",
  strategyVersionId: "strategyVersionId",
} as const;
