import type {
  ContactEnrichmentMetadata,
  ContactEnrichmentOutcome,
  ContactEnrichmentPort,
} from "./contact-enrichment-port.ts";
import {
  parseClaimEnrichmentAttemptCommand,
  parseEnrichmentMetadata,
  parseEnrichmentOutcome,
  type ClaimEnrichmentAttemptCommand,
} from "./enrichment-work-commands.ts";
import {
  parseClaimEnrichmentAttemptResult,
  parseSettleEnrichmentAttemptResult,
  type ClaimEnrichmentAttemptResult,
  type EnrichmentWorkPort,
  type SettleEnrichmentAttemptResult,
} from "./enrichment-work-port.ts";

export type ExecuteEnrichmentWorkResult =
  | Exclude<ClaimEnrichmentAttemptResult, { outcome: "admitted" }>
  | SettleEnrichmentAttemptResult;

const unknownMetadata: ContactEnrichmentMetadata = Object.freeze({
  creditsUsed: null,
  requestId: null,
  retryAfterMs: null,
  rateRemaining: null,
});

function safeMetadata(input: unknown): ContactEnrichmentMetadata {
  if (typeof input !== "object" || input === null || !("metadata" in input))
    return unknownMetadata;
  const metadata = input.metadata;
  if (typeof metadata !== "object" || metadata === null) return unknownMetadata;
  // A malformed address/status/request ID cannot erase separately valid cost or
  // cooldown evidence. Validate each field independently without copying raw data.
  return {
    creditsUsed:
      "creditsUsed" in metadata
        ? (parseEnrichmentMetadata({
            ...unknownMetadata,
            creditsUsed: metadata.creditsUsed,
          })?.creditsUsed ?? null)
        : null,
    requestId:
      "requestId" in metadata
        ? (parseEnrichmentMetadata({
            ...unknownMetadata,
            requestId: metadata.requestId,
          })?.requestId ?? null)
        : null,
    retryAfterMs:
      "retryAfterMs" in metadata
        ? (parseEnrichmentMetadata({
            ...unknownMetadata,
            retryAfterMs: metadata.retryAfterMs,
          })?.retryAfterMs ?? null)
        : null,
    rateRemaining:
      "rateRemaining" in metadata
        ? (parseEnrichmentMetadata({
            ...unknownMetadata,
            rateRemaining: metadata.rateRemaining,
          })?.rateRemaining ?? null)
        : null,
  };
}

/**
 * One sensitive worker operation, with no registration, composition or provider
 * lookup capability of its own. The database claim ends before the network call;
 * all business/effect settlement is delegated back in one transaction. This does
 * not use executeProviderEffect, whose separate generic completion is unsuitable.
 *
 * The return is safe for a workflow step. An admitted receipt/profile or raw
 * provider result must never become a step input/output. The provider adapter
 * still checks the deadline immediately before its one fetch and aborts on time.
 * Local time checks are necessary only: durable ownership, suppression, cooldown,
 * admission and possible-call budgets are the protected command's responsibility.
 */
export async function executeEnrichmentWork(
  ports: Readonly<{
    work: Pick<
      EnrichmentWorkPort,
      | "claimEnrichmentAttempt"
      | "completeEnrichmentAttempt"
      | "failEnrichmentAttempt"
    >;
    provider: ContactEnrichmentPort;
  }>,
  input: ClaimEnrichmentAttemptCommand,
  clock: Readonly<{ now: () => Date }>,
): Promise<ExecuteEnrichmentWorkResult> {
  const command = parseClaimEnrichmentAttemptCommand(input);
  if (command === null) return { outcome: "unavailable" };
  const claim = parseClaimEnrichmentAttemptResult(
    await ports.work.claimEnrichmentAttempt(command),
  );
  if (claim === null) return { outcome: "unavailable" };
  if (
    claim.outcome === "admitted" ||
    claim.outcome === "reconciliation_required"
  ) {
    if (
      claim.workItemId !== command.workItemId ||
      claim.fence.expectedGeneration !== command.expectedGeneration
    )
      return { outcome: "unavailable" };
  }
  // In particular, resumed/expired/completed effect claims cannot dispatch here.
  // M4 recovery reconciles evidence or terminalizes ambiguity before a replacement
  // can return through a new call to the admission command. No lookup is invented.
  if (claim.outcome !== "admitted") return claim;

  const now = clock.now().valueOf();
  const deadline = now + 30_000;
  let result: ContactEnrichmentOutcome;
  if (
    !Number.isFinite(now) ||
    Date.parse(claim.permit.acquiredAt) > now ||
    deadline >= Date.parse(claim.permit.expiresAt)
  ) {
    result = {
      outcome: "failed",
      errorCode: "provider_timeout",
      dispatched: false,
      metadata: unknownMetadata,
    };
  } else {
    // Catch only the provider invocation. A failed/unknown database settlement must
    // propagate; trying a second settlement could overwrite a successful commit.
    try {
      const raw: unknown = await ports.provider.enrich(
        { profileUrl: claim.profileUrl },
        { correlationId: command.correlationId, deadline: new Date(deadline) },
      );
      result = parseEnrichmentOutcome(raw) ?? {
        outcome: "failed",
        errorCode: "provider_response_malformed",
        dispatched: true,
        metadata: safeMetadata(raw),
      };
    } catch {
      // An exception supplies no trustworthy evidence of a definite non-dispatch.
      result = {
        outcome: "ambiguous",
        errorCode: "provider_unavailable",
        dispatched: true,
        metadata: unknownMetadata,
      };
    }
  }

  const settlement =
    result.outcome === "accepted"
      ? await ports.work.completeEnrichmentAttempt({
          fence: claim.fence,
          result,
          correlationId: command.correlationId,
        })
      : await ports.work.failEnrichmentAttempt({
          fence: claim.fence,
          result,
          correlationId: command.correlationId,
        });
  return (
    parseSettleEnrichmentAttemptResult(settlement) ?? { outcome: "unavailable" }
  );
}
