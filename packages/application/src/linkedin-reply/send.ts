import type {
  HeyReachReplyAmbiguousCode,
  HeyReachReplyPort,
  HeyReachReplyRejectionCode,
  HeyReachReplyResult,
} from "../heyreach-reply-port.ts";
import {
  heyReachReplyAmbiguousCodes,
  heyReachReplyRejectionCodes,
} from "../heyreach-reply-port.ts";
import {
  executeProviderEffect,
  type ProviderIdempotencyPort,
} from "../provider-effects.ts";
import {
  linkedInTriageReplyProviderEffectName,
  type LinkedInTriageReplyClaimRefusalCode,
  type LinkedInTriageReplyFence,
  type LinkedInTriageReplyResult,
  type LinkedInTriageReplyState,
  type LinkedInTriageReplyStorePort,
} from "./ports.ts";

/** The send row's lease. Shorter than the effect lease, so the row lapses
 * first and the claim, not the effect executor, decides what a lapsed attempt
 * means. Longer than the provider call, so a live call is never reclaimed. */
export const linkedInTriageReplyLeaseSeconds = 120;
export const linkedInTriageReplyEffectLeaseSeconds = 180;
const providerCallMilliseconds = 20_000;

export type SendLinkedInTriageReplyPorts = Readonly<{
  /** The manual-reply gate with key and workspace, read per delivery. False
   * means nothing is claimed and the send stays queued. */
  canDispatch: () => boolean;
  /** 64-char lowercase hex sha256 of the injected HeyReach key, no prefix. */
  credentialSha256: string;
  idempotency: ProviderIdempotencyPort;
  now: () => Date;
  provider: HeyReachReplyPort;
  store: Pick<
    LinkedInTriageReplyStorePort,
    | "claimLinkedInTriageReply"
    | "markLinkedInTriageReplyDispatching"
    | "recordLinkedInTriageReplyResult"
    | "expediteLinkedInReplyPoll"
  >;
  /** The configured HeyReach workspace; a claim for another is never sent. */
  workspaceId: string;
}>;

/** Identifiers and codes only: safe to leave the private step. */
export type SendLinkedInTriageReplyResult =
  | Readonly<{
      outcome:
        | "not_enabled"
        | "workspace_mismatch"
        | "stale"
        | "not_found"
        | "invalid_request";
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  /** Back in the queue until the next budget day; nothing was sent. */
  | Readonly<{ outcome: "deferred_budget"; retryAt: string }>
  | Readonly<{
      outcome: "refused";
      code: LinkedInTriageReplyClaimRefusalCode;
    }>
  | Readonly<{ outcome: "recorded"; state: LinkedInTriageReplyState }>;

/** Thrown for a state the next delivery must look at again, never resend. */
export class LinkedInTriageReplyRetryableError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "LinkedInTriageReplyRetryableError";
  }
}

function isRejectionCode(value: string): value is HeyReachReplyRejectionCode {
  return (heyReachReplyRejectionCodes as readonly string[]).includes(value);
}
function isAmbiguousCode(value: string): value is HeyReachReplyAmbiguousCode {
  return (heyReachReplyAmbiguousCodes as readonly string[]).includes(value);
}

/**
 * Claim, rerun admission under the fence while marking possible dispatch, call
 * HeyReach once as a claimed provider effect, record the outcome, then make
 * the inbox poll due so the echo confirms it. Nothing here resends: a definite
 * refusal settles `failed`, anything that may hide a sent message settles
 * `unknown`, and the effect's reconcile hook reports indeterminate so the
 * executor can never read "absent" and call again.
 */
export async function sendLinkedInTriageReply(
  ports: SendLinkedInTriageReplyPorts,
  command: Readonly<{ sendId: string; claimToken: string }>,
): Promise<SendLinkedInTriageReplyResult> {
  if (!ports.canDispatch()) return Object.freeze({ outcome: "not_enabled" });
  const claimed = await ports.store.claimLinkedInTriageReply({
    sendId: command.sendId,
    claimToken: command.claimToken,
    leaseSeconds: linkedInTriageReplyLeaseSeconds,
  });
  switch (claimed.outcome) {
    case "stale":
    case "not_found":
    case "invalid_request":
      return Object.freeze({ outcome: claimed.outcome });
    case "busy":
      return Object.freeze({ outcome: "busy", retryAt: claimed.retryAt });
    case "refused":
      return Object.freeze({ outcome: "refused", code: claimed.code });
    case "claimed":
      break;
  }
  const { claim } = claimed;
  // Unmarked claims lapse back to queued, so stopping here is provably unsent.
  if (!ports.canDispatch()) return Object.freeze({ outcome: "not_enabled" });
  if (claim.workspaceId !== ports.workspaceId)
    return Object.freeze({ outcome: "workspace_mismatch" });
  const fence: LinkedInTriageReplyFence = {
    sendId: claim.sendId,
    claimToken: claim.claimToken,
    claimGeneration: claim.claimGeneration,
  };

  const marked = await ports.store.markLinkedInTriageReplyDispatching(
    fence,
    ports.credentialSha256,
  );
  switch (marked.outcome) {
    case "stale":
    case "not_found":
    case "invalid_request":
      return Object.freeze({ outcome: marked.outcome });
    case "refused":
      return Object.freeze({ outcome: "refused", code: marked.code });
    case "deferred_budget":
      return Object.freeze({
        outcome: "deferred_budget",
        retryAt: marked.retryAt,
      });
    case "dispatching":
      break;
  }

  let answer: HeyReachReplyResult | null = null;
  const effect = await executeProviderEffect(
    { idempotency: ports.idempotency },
    {
      fingerprint: Object.freeze({
        effectName: linkedInTriageReplyProviderEffectName,
        provider: "heyreach" as const,
        subjectId: claim.sendId,
      }),
      resourceType: "linkedin_message",
      perform: async (identity) => {
        const now = ports.now();
        answer = await ports.provider.sendMessage(
          {
            workspaceId: claim.workspaceId,
            senderAccountId: claim.senderAccountId,
            conversationId: claim.conversationId,
            message: claim.bodyText,
          },
          {
            correlationId: claim.correlationId,
            deadline: new Date(now.getTime() + providerCallMilliseconds),
            idempotencyKey: identity.idempotencyKey,
            providerConnectionId: claim.providerConnectionId,
            reconciliationTag: identity.reconciliationTag,
          },
        );
        switch (answer.outcome) {
          case "acknowledged":
            return Object.freeze({
              externalId: null,
              outcome: "accepted" as const,
            });
          case "rejected":
            return Object.freeze({
              errorCode: answer.errorCode,
              kind: answer.kind,
              outcome: "rejected" as const,
              // Settled failed below; releasing the effect would reopen it.
              retryable: false,
            });
          case "ambiguous":
            return Object.freeze({
              outcome: "ambiguous" as const,
              reasonCode: answer.reasonCode,
            });
        }
      },
      // HeyReach names no sent message. Only the inbox echo can confirm it.
      reconcile: () =>
        Promise.resolve(
          Object.freeze({
            reasonCode: "linkedin_reply_settled_by_echo",
            state: "indeterminate" as const,
          }),
        ),
    },
    { leaseSeconds: linkedInTriageReplyEffectLeaseSeconds, now: ports.now() },
  );

  // `answer` is assigned inside `perform`, which TypeScript cannot see.
  const provider = answer as HeyReachReplyResult | null;
  let result: LinkedInTriageReplyResult;
  switch (effect.outcome) {
    case "accepted":
    case "confirmed":
      // A replayed completion is the stored acknowledgement of this send.
      result = { kind: "accepted" };
      break;
    case "failed": {
      const code =
        provider?.outcome === "rejected"
          ? provider.errorCode
          : effect.errorCode;
      // A stored failure this lane did not write cannot prove nothing went.
      result =
        !effect.retryable && isRejectionCode(code)
          ? { kind: "rejected", failureCode: code }
          : { kind: "ambiguous", unknownCode: "provider_unavailable" };
      break;
    }
    case "ambiguous":
      result = {
        kind: "ambiguous",
        unknownCode:
          provider?.outcome === "ambiguous"
            ? provider.reasonCode
            : isAmbiguousCode(effect.reasonCode)
              ? effect.reasonCode
              : "provider_unavailable",
      };
      break;
    case "in_flight":
    case "reconciled_absent":
    case "blocked":
      // The send stays dispatching; its lease lapses and the next claim
      // settles it unknown rather than calling.
      throw new LinkedInTriageReplyRetryableError(
        `linkedin_reply_effect_${effect.outcome}`,
      );
  }

  const recorded = await ports.store.recordLinkedInTriageReplyResult(
    fence,
    result,
  );
  if (recorded.outcome === "not_found")
    throw new LinkedInTriageReplyRetryableError("linkedin_reply_vanished");
  if (recorded.outcome !== "recorded")
    return Object.freeze({ outcome: recorded.outcome });
  if (result.kind !== "rejected") {
    // Best effort: the regular poll cadence still reads the echo.
    await ports.store
      .expediteLinkedInReplyPoll({ sendId: claim.sendId })
      .catch(() => undefined);
  }
  return Object.freeze({ outcome: "recorded", state: recorded.state });
}
