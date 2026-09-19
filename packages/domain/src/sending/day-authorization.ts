import {
  checkScopedSendingAuthority,
  type ScopedSendingAuthority,
  type ScopedSendingAuthorityContext,
} from "./scoped-authority.ts";
import { parseSendingDayPolicy, type SendingDayPolicy } from "./day-policy.ts";
import {
  resolveSendingDayWindow,
  sendingPolicyDayAt,
  type SendingWindow,
} from "./calendar.ts";

export const sendingDayProofRequirements = Object.freeze([
  "all_step_and_carry_over_counting",
  "counter_reset_time_zone",
  "same_day_counter_preservation",
  "unattended_window_expiry",
  "reopen_unfinished_positions",
  "stale_control_fencing",
  "seven_zero_day_restart",
] as const);
export type SendingDayProofRequirement =
  (typeof sendingDayProofRequirements)[number];

/** Closed alternate permission; general callers retain their original contract.
 * Scope context comes from the actual prepared operation, never the grant alone. */
export type SendingDayAuthorityInput =
  | Readonly<{
      verifiedCapabilities: readonly SendingDayProofRequirement[];
      scopedAuthority?: never;
      scopedContext?: never;
    }>
  | Readonly<{
      scopedAuthority: ScopedSendingAuthority;
      scopedContext: Omit<ScopedSendingAuthorityContext, "now">;
      verifiedCapabilities?: never;
    }>;

export type SendingDayAuthorizationSnapshot = Readonly<{
  mailboxId: string;
  providerCampaignId: string;
  policyRevision: string;
  generation: number;
  totalAllowance: number;
  window: SendingWindow;
  verifiedAt: number;
  providerState: "inactive" | "active";
}>;

export type SendingDayControlCheck =
  | Readonly<{
      status: "eligible";
      window: SendingWindow;
      totalAllowance: number;
    }>
  | Readonly<{
      status: "blocked";
      reason:
        | "invalid_input"
        | "outside_window"
        | "stale_authorization"
        | "proof_unavailable"
        | "evidence_incomplete"
        | "unresolved_control"
        | "held"
        | "review_required"
        | "lifecycle_unavailable"
        | "readback_required";
    }>;

/**
 * Necessary local checks only. This pure result cannot configure/activate a
 * provider, acquire a claim, establish proof or replace a fresh pre-HTTP recheck.
 * totalAllowance is the canonical day-policy result, never remaining headroom.
 * Lead-specific holds are deliberately checked by the lead add/resume command.
 */
export function checkSendingDayControl(
  input: Readonly<{
    now: Date;
    policy: SendingDayPolicy;
    mailboxId: string;
    providerCampaignId: string;
    policyRevision: string;
    desiredGeneration: number;
    totalAllowance: number;
    authorization: SendingDayAuthorizationSnapshot | null;
    operation: "activate" | "release";
    countsComplete: boolean;
    priorOutcomesComplete: boolean;
    unresolvedControl: boolean;
    lifecycleReady: boolean;
    reviewCurrent: boolean;
    campaignHeld: boolean;
    mailboxHeld: boolean;
  }> &
    SendingDayAuthorityInput,
): SendingDayControlCheck {
  const block = (
    reason: Extract<SendingDayControlCheck, { status: "blocked" }>["reason"],
  ): SendingDayControlCheck => Object.freeze({ status: "blocked", reason });
  const policy = parseSendingDayPolicy(input.policy);
  if (
    policy.status === "unavailable" ||
    !Number.isFinite(input.now.getTime()) ||
    !["activate", "release"].includes(input.operation) ||
    ![input.mailboxId, input.providerCampaignId, input.policyRevision].every(
      (id) => id.trim().length > 0,
    ) ||
    !Number.isSafeInteger(input.desiredGeneration) ||
    input.desiredGeneration < 1 ||
    !Number.isSafeInteger(input.totalAllowance) ||
    input.totalAllowance < 1 ||
    input.totalAllowance > policy.value.dailyCap
  ) {
    return block("invalid_input");
  }
  const day = sendingPolicyDayAt(input.now, input.policy.timeZone);
  if (day.status === "unavailable") return block("invalid_input");
  const resolved = resolveSendingDayWindow(day.value, policy.value);
  if (resolved.status === "unavailable") return block("invalid_input");
  const window = resolved.value;
  if (
    window === null ||
    input.now.getTime() < window.opensAt ||
    input.now.getTime() >= window.closesAt
  )
    return block("outside_window");
  if (
    "scopedAuthority" in input
      ? input.verifiedCapabilities !== undefined ||
        input.scopedContext === undefined ||
        !checkScopedSendingAuthority(input.scopedAuthority, {
          ...input.scopedContext,
          now: input.now.getTime(),
          sendingInboxId: input.mailboxId,
          providerCampaignId: input.providerCampaignId,
          policyDay: day.value,
          opensAt: window.opensAt,
          closesAt: window.closesAt,
          totalAllowance: input.totalAllowance,
        })
      : sendingDayProofRequirements.some(
          (proof) => !input.verifiedCapabilities.includes(proof),
        )
  )
    return block("proof_unavailable");
  if (input.countsComplete !== true || input.priorOutcomesComplete !== true)
    return block("evidence_incomplete");
  if (input.unresolvedControl !== false) return block("unresolved_control");
  if (input.lifecycleReady !== true) return block("lifecycle_unavailable");
  if (input.reviewCurrent !== true) return block("review_required");
  if (input.campaignHeld !== false || input.mailboxHeld !== false)
    return block("held");
  const auth = input.authorization;
  if (auth === null) return block("readback_required");
  const verifiedDay = sendingPolicyDayAt(
    new Date(auth.verifiedAt),
    policy.value.timeZone,
  );
  if (
    auth.mailboxId !== input.mailboxId ||
    auth.providerCampaignId !== input.providerCampaignId ||
    auth.policyRevision !== input.policyRevision ||
    auth.generation !== input.desiredGeneration ||
    auth.totalAllowance !== input.totalAllowance ||
    auth.window.policyDay !== day.value ||
    auth.window.timeZone !== policy.value.timeZone ||
    auth.window.opensAt !== window.opensAt ||
    auth.window.closesAt !== window.closesAt ||
    !Number.isFinite(auth.verifiedAt) ||
    verifiedDay.status !== "available" ||
    verifiedDay.value !== day.value ||
    auth.verifiedAt > input.now.getTime()
  )
    return block("stale_authorization");
  if (
    (input.operation === "activate" && auth.providerState !== "inactive") ||
    (input.operation === "release" && auth.providerState !== "active")
  )
    return block("readback_required");
  return Object.freeze({
    status: "eligible",
    window,
    totalAllowance: input.totalAllowance,
  });
}
