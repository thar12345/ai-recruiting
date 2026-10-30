import type {
  sendingOrderInvalidReasons,
  sendingOrderMailboxReasons,
} from "@provena/contracts";
import type { CampaignLaunchGate } from "@provena/domain";

/**
 * What a sending command tells the operator. The launch refusal deliberately
 * carries every unmet gate and the numbers behind the warm-up one, because PRD
 * V1-OUT-4 is a hard block and the operator's only recourse is to know exactly
 * what is not yet true.
 */

export type SendingErrorCode =
  | "conflict"
  | "sending-approval-required"
  | "domain-already-ordered"
  | "domain-not-ready"
  | "local-part-taken"
  | "inbox-local-part-invalid"
  | "mailbox-has-sent"
  | "mailbox-conflict"
  | "mailbox-not-found"
  | "nothing-to-retire"
  | "role-already-set-up"
  | "sending-campaign-live"
  | "sending-has-sent"
  | "too-many-inboxes"
  | "inbox-required"
  | "invalid-inbox-fields"
  | "invalid-order"
  | "invalid-forwarding-domain"
  | "not-found"
  | "order-refused"
  | "unavailable";

export type InboxFieldName = "firstName" | "lastName" | "localPart" | "title";

/**
 * One refused mailbox field, named by the row's one-based position in the
 * dialog so the refusal can land on the input rather than only in the summary.
 */
export type InboxFieldError = Readonly<{
  field: InboxFieldName;
  position: number;
}>;

export type SendingOrderRefusalReason =
  (typeof sendingOrderInvalidReasons)[number];

export type SendingMailboxRefusalReason =
  (typeof sendingOrderMailboxReasons)[number];

/** A mailbox the provider's simulation refused, by its row in the dialog. */
export type MailboxRefusal = Readonly<{
  position: number;
  reason: SendingMailboxRefusalReason;
}>;

/**
 * The order was recorded without the provider confirming it first, so the
 * domain and mailbox names are confirmed when the worker places the order.
 */
export type SendingOrderNote = "confirmed_at_order";

/**
 * What the domain field learns when the CPL leaves it. `invalid` is the
 * action refusing a malformed name the field has already flagged, so the
 * badge shows nothing rather than a provider verdict on a non-domain.
 */
export type SendingDomainAvailability =
  | Readonly<{ outcome: "available" }>
  | Readonly<{ outcome: "invalid" }>
  | Readonly<{ outcome: "restricted" }>
  | Readonly<{ outcome: "taken"; suggestions: readonly string[] }>
  | Readonly<{ outcome: "unverified" }>;

/**
 * A mailbox as it was described before its domain was retired. The setup
 * dialog reopens with these, so choosing a different domain costs the CPL the
 * domain name only rather than every person on it.
 */
export type RetiredMailboxDraft = Readonly<{
  firstName: string;
  lastName: string;
  localPart: string;
  title: string;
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
      code: Exclude<SendingErrorCode, "invalid-inbox-fields" | "order-refused">;
      status: "error";
    }>
  | Readonly<{
      code: "invalid-inbox-fields";
      inboxFields: readonly InboxFieldError[];
      status: "error";
    }>
  | Readonly<{
      code: "order-refused";
      mailboxes: readonly MailboxRefusal[];
      reason: SendingOrderRefusalReason;
      status: "error";
    }>
  | Readonly<{
      code: "domain-ordered";
      note: SendingOrderNote | null;
      status: "success";
    }>
  | Readonly<{
      code: "sending-retired";
      mailboxes: readonly RetiredMailboxDraft[];
      status: "success";
    }>
  | Readonly<{
      code: "identity-updated" | "launched" | "mailbox-added";
      status: "success";
    }>;

export const idleSendingMutationState = Object.freeze({
  status: "idle",
} as const satisfies SendingMutationState);
