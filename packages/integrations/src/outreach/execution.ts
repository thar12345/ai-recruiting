import "server-only";

import type {
  ProviderCallContext,
  ProviderCallOutcome,
  ProviderErrorKind,
} from "@provena/application";

export {
  digestLiveLocalDatabaseIdentity,
  digestLiveLocalSendingPlanV1,
  digestLiveLocalTestRecipientAddress,
  generateLiveLocalPermitSigningSecret,
  signLiveLocalOutreachPermitV1,
  verifyLiveLocalOutreachPermitV1,
  type LiveLocalPermitFailureReason,
  type SignedLiveLocalOutreachPermitV1,
  type VerifyLiveLocalOutreachPermitResult,
} from "./live-local-permit.ts";

/**
 * Provider-neutral execution scaffolding. Every outreach adapter needs the same
 * three things and gets them wrong in the same three ways, so they are written
 * once and reviewed once:
 *
 * - a thrown error that carries a classification and nothing else;
 * - one mapping from HTTP status to that classification, matching the retry
 *   table in the integration contracts;
 * - a deadline that is actually enforced, and whose expiry becomes `ambiguous`
 *   rather than a failure.
 *
 * There is no adapter here, and there will not be one until the F5 spike records
 * observed behavior for each provider. What is written against documentation is
 * a guess, and a guess in this layer contacts a real person twice.
 */

/** Integration contract defaults. Interactive calls are the send path. */
export const interactiveProviderTimeoutMs = 10_000;
export const searchProviderTimeoutMs = 30_000;

export type ProviderErrorDetails = Readonly<{
  kind: ProviderErrorKind;
  /** The provider's HTTP status, when there was a response. */
  status: number | null;
  /** Milliseconds the provider asked us to wait, when it said so. */
  retryAfterMs: number | null;
  retryable: boolean;
}>;

/**
 * The only error an adapter may throw across its boundary. It carries a code and
 * a classification; it never carries a response body, a request payload, a
 * header, or a URL, because a thrown error is persisted as an Inngest step
 * result and reaches Sentry.
 */
export class ProviderCallError extends Error {
  readonly kind: ProviderErrorKind;
  readonly retryAfterMs: number | null;
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(errorCode: string, details: ProviderErrorDetails) {
    super(errorCode);
    this.name = "ProviderCallError";
    this.kind = details.kind;
    this.retryAfterMs = details.retryAfterMs;
    this.retryable = details.retryable;
    this.status = details.status;
  }
}

/**
 * Map one HTTP status onto the retry taxonomy.
 *
 * `409` is classified `conflict` and is deliberately *not* retryable here: the
 * integration contracts require it to be reconciled against provider state
 * first, and letting it retry would skip that.
 *
 * `401` and `403` are not retryable either. A single retry after a credential
 * refresh is a decision for the adapter that owns the refresh; from the status
 * alone the right outcome is to mark the connection degraded.
 */
export function classifyProviderHttpStatus(
  status: number,
  retryAfterSeconds: number | null = null,
): ProviderErrorDetails {
  const retryAfterMs =
    retryAfterSeconds === null ? null : Math.max(0, retryAfterSeconds) * 1_000;

  if (status === 408 || status === 425) {
    return frozenDetails("transient", status, retryAfterMs, true);
  }
  if (status === 429) {
    return frozenDetails("rate_limited", status, retryAfterMs, true);
  }
  if (status === 401 || status === 403) {
    return frozenDetails("unauthorized", status, retryAfterMs, false);
  }
  if (status === 409) {
    return frozenDetails("conflict", status, retryAfterMs, false);
  }
  if (status >= 500) {
    return frozenDetails("transient", status, retryAfterMs, true);
  }
  if (status >= 400) {
    return frozenDetails("invalid_request", status, retryAfterMs, false);
  }
  return frozenDetails("unknown", status, retryAfterMs, false);
}

function frozenDetails(
  kind: ProviderErrorKind,
  status: number | null,
  retryAfterMs: number | null,
  retryable: boolean,
): ProviderErrorDetails {
  return Object.freeze({ kind, retryAfterMs, retryable, status });
}

export type ProviderDeadlineOptions = Readonly<{
  /** Injected in tests. Production passes nothing and uses the wall clock. */
  now?: () => number;
}>;

/**
 * Run one provider call under `context.deadline` with a real `AbortSignal`, and
 * convert the failure modes into a `ProviderCallOutcome`.
 *
 * The classification that matters is the timeout. A request that was aborted may
 * still have been executed by the provider, so it becomes `ambiguous` — the one
 * state the durable executor will not retry — rather than a transient failure.
 */
export async function callProviderWithDeadline<T>(
  context: ProviderCallContext,
  run: (signal: AbortSignal) => Promise<T>,
  toOutcome: (value: T) => ProviderCallOutcome,
  options: ProviderDeadlineOptions = {},
): Promise<ProviderCallOutcome> {
  const now = options.now ?? Date.now;
  const remainingMs = context.deadline.getTime() - now();

  if (remainingMs <= 0) {
    return Object.freeze({
      outcome: "ambiguous",
      reasonCode: "provider_deadline_expired_before_call",
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, remainingMs);

  try {
    return toOutcome(await run(controller.signal));
  } catch (error: unknown) {
    if (controller.signal.aborted) {
      return Object.freeze({
        outcome: "ambiguous",
        reasonCode: "provider_call_deadline_exceeded",
      });
    }
    if (error instanceof ProviderCallError) {
      return error.retryable
        ? Object.freeze({
            errorCode: error.message,
            kind: error.kind,
            outcome: "rejected",
            retryable: true,
          })
        : Object.freeze({
            errorCode: error.message,
            kind: error.kind,
            outcome: "rejected",
            retryable: false,
          });
    }
    // An unrecognized throw may be a socket failure after the request was
    // written. It is never assumed to have failed.
    return Object.freeze({
      outcome: "ambiguous",
      reasonCode: "provider_call_failed_unclassified",
    });
  } finally {
    clearTimeout(timer);
  }
}
