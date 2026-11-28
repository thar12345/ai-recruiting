import type { SuppressionIdentifierKind } from "@provena/domain";

/**
 * What a suppression command tells the CPL.
 *
 * The success state carries how much in-flight outreach the cascade stopped,
 * because PRD V1-OUT-24's promise is that suppression is honored everywhere
 * instantly, and a count is the only way that is observable rather than
 * asserted. Zero is a normal, meaningful answer: a client do-not-contact entry
 * for someone never sourced stops nothing and still protects them at surface
 * and at send.
 */

export type SuppressionErrorCode =
  | "linkedin-control-incomplete"
  | "company-not-found"
  | "forbidden"
  | "identifier-required"
  | "invalid-email"
  | "invalid-linkedin-url"
  | "name-required"
  | "unavailable";

export type SuppressionMutationState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: SuppressionErrorCode; status: "error" }>
  | Readonly<{
      identifierKinds: readonly SuppressionIdentifierKind[];
      outcome:
        "already_suppressed" | "created" | "identifiers_added" | "reactivated";
      status: "success";
      stoppedSequenceMemberCount: number;
    }>;

export const idleSuppressionMutationState: SuppressionMutationState =
  Object.freeze({ status: "idle" });
