import type { CampaignLaunchGate } from "@provena/domain";

/**
 * What a sending command tells the operator. The launch refusal deliberately
 * carries every unmet gate and the numbers behind the warm-up one, because PRD
 * V1-OUT-4 is a hard block and the operator's only recourse is to know exactly
 * what is not yet true.
 */

export type SendingErrorCode =
  | "conflict"
  | "domain-already-ordered"
  | "inbox-local-part-invalid"
  | "role-already-set-up"
  | "too-many-inboxes"
  | "inbox-required"
  | "invalid-inbox-fields"
  | "invalid-order"
  | "not-found"
  | "unavailable";

export type InboxFieldName =
  "firstName" | "lastName" | "localPart" | "signatureText";

/**
 * One refused mailbox field, named by the row's one-based position in the
 * dialog so the refusal can land on the input rather than only in the summary.
 */
export type InboxFieldError = Readonly<{
  field: InboxFieldName;
  position: number;
}>;

export type LaunchBlockDetail = Readonly<{
  healthScore: number | null;
  minimumHealthScore: number;
  minimumWarmupHours: number;
  safeToSendAt: string | null;
  unmet: readonly CampaignLaunchGate[];
}>;

export type SendingMutationState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ block: LaunchBlockDetail; status: "blocked" }>
  | Readonly<{
      code: Exclude<SendingErrorCode, "invalid-inbox-fields">;
      status: "error";
    }>
  | Readonly<{
      code: "invalid-inbox-fields";
      inboxFields: readonly InboxFieldError[];
      status: "error";
    }>
  | Readonly<{
      code: "cap-lowered" | "domain-ordered" | "inbox-claimed" | "launched";
      status: "success";
    }>;

export const idleSendingMutationState = Object.freeze({
  status: "idle",
} as const satisfies SendingMutationState);
