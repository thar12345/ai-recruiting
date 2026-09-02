import type { CampaignLaunchGate } from "@provena/domain";

/**
 * What a sending command tells the operator. The launch refusal deliberately
 * carries every unmet gate and the numbers behind the warm-up one, because PRD
 * V1-OUT-4 is a hard block and the operator's only recourse is to know exactly
 * what is not yet true.
 */

export type SendingErrorCode =
  | "cap-above-ceiling"
  | "cap-raise-forbidden"
  | "conflict"
  | "domain-already-ordered"
  | "inbox-local-part-invalid"
  | "inbox-required"
  | "invalid-order"
  | "no-account-type"
  | "not-found"
  | "unavailable";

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
  | Readonly<{ code: SendingErrorCode; status: "error" }>
  | Readonly<{
      code: "cap-lowered" | "domain-ordered" | "inbox-claimed" | "launched";
      status: "success";
    }>;

export const idleSendingMutationState = Object.freeze({
  status: "idle",
} as const satisfies SendingMutationState);
