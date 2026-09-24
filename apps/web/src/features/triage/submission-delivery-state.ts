import type { SubmissionDeliveryView } from "@provena/application";

export type SubmissionDeliveryState =
  | Readonly<{ status: "disabled" | "unavailable" }>
  | Readonly<{ status: "ready"; delivery: SubmissionDeliveryView | null }>;

export type SubmissionDeliveryActionState =
  | Readonly<{ status: "success" }>
  | Readonly<{ status: "conflict" }>
  | Readonly<{
      status: "error";
      code:
        | "not_enabled"
        | "invalid"
        | "not_found"
        | "not_pending"
        | "not_failed"
        | "unavailable"
        | "channel_unhealthy";
      reason?: string;
    }>;
