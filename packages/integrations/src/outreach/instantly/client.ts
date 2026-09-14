import { Instantly, RequiredError, ResponseError } from "@instantlyai/sdk";
import {
  sendingInfrastructureCallNames,
  type ProviderCallContext,
  type SendingInfrastructureCallOutcome,
  type SendingInfrastructureMethod,
} from "@provena/application";
import type { z } from "zod";

import {
  callProviderWithDeadline,
  classifyProviderHttpStatus,
  ProviderCallError,
} from "../execution.ts";
import {
  bucketDuration,
  bucketHttpStatus,
  createCallTrace,
  type InstantlyCallTrace,
  type InstantlyTelemetry,
  type UnknownEnumTally,
} from "./telemetry.ts";

export type InstantlyFetch = typeof fetch;

export type InstantlyClientOptions = Readonly<{
  apiKey: string;
  /**
   * The only transport. Injected by the composition root so the adapter never
   * reaches for a global, and so a test can serve fixtures without a socket.
   */
  fetchApi: InstantlyFetch;
}>;

/**
 * The SDK sends the key as a bearer token on every request. It is held inside
 * the SDK's configuration and read back by nothing here: no error, outcome, or
 * telemetry event has access to it.
 */
export function createInstantlyClient(
  options: InstantlyClientOptions,
): Instantly {
  return new Instantly({ apiKey: options.apiKey, fetchApi: options.fetchApi });
}

export type InstantlyCallRunner = <T>(
  method: SendingInfrastructureMethod,
  context: ProviderCallContext,
  run: (signal: AbortSignal, tally: UnknownEnumTally) => Promise<T>,
) => Promise<SendingInfrastructureCallOutcome<T>>;

export type InstantlyCallRunnerOptions = Readonly<{
  /** Injected in tests. Production passes nothing and uses the wall clock. */
  now?: () => number;
  telemetry: InstantlyTelemetry;
}>;

const malformedResponseDetails = Object.freeze({
  kind: "invalid_request" as const,
  retryAfterMs: null,
  retryable: false,
  status: null,
});

/**
 * Validate a provider body against its adapter-local schema. A body the schema
 * rejects is a definite, non-retryable rejection rather than an ambiguity:
 * the provider answered, and Provena cannot act on what it said.
 */
export function parseResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ProviderCallError(
      "provider_response_malformed",
      malformedResponseDetails,
    );
  }
  return result.data;
}

function readRetryAfterSeconds(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (header === null) {
    return null;
  }
  const seconds = Number.parseInt(header, 10);
  return Number.isFinite(seconds) ? seconds : null;
}

/**
 * Run one SDK call and translate its failures into the executor's taxonomy.
 *
 * Reads and simulations classify HTTP/schema failures as rejections. A paid
 * order's 408, server error or malformed success cannot prove that it was not
 * placed, so its durable owner must reconcile before another order. A
 * `RequiredError` means the SDK refused to send at all. Transport failures
 * remain ambiguous for the same reason.
 */
export async function withProviderCall<T>(
  trace: InstantlyCallTrace,
  run: () => Promise<T>,
  paidOrder = false,
): Promise<T> {
  try {
    const value = await run();
    trace.statusBucket = "http_2xx";
    return value;
  } catch (error: unknown) {
    if (error instanceof ResponseError) {
      const status = error.response.status;
      trace.statusBucket = bucketHttpStatus(status);
      if (paidOrder && (status === 408 || status >= 500))
        throw new Error("provider_mutation_unconfirmed");
      throw new ProviderCallError(
        `provider_http_${String(status)}`,
        classifyProviderHttpStatus(
          status,
          readRetryAfterSeconds(error.response),
        ),
      );
    }
    if (error instanceof ProviderCallError) {
      // Only `parseResponse` raises this inside a call, and the SDK reads a
      // body only after a 2xx status.
      trace.statusBucket = "http_2xx";
      if (paidOrder && error.message === "provider_response_malformed")
        throw new Error("provider_mutation_unconfirmed");
      throw error;
    }
    if (error instanceof SyntaxError) {
      trace.statusBucket = "http_2xx";
      if (paidOrder) throw new Error("provider_mutation_unconfirmed");
      throw new ProviderCallError(
        "provider_response_malformed",
        malformedResponseDetails,
      );
    }
    if (error instanceof RequiredError) {
      throw new ProviderCallError("provider_request_invalid", {
        kind: "invalid_request",
        retryAfterMs: null,
        retryable: false,
        status: null,
      });
    }
    // `FetchError` (the SDK's wrapper for an abort, a timeout, or a socket
    // failure) and anything unrecognized fall through unchanged.
    throw error;
  }
}

/**
 * Turn a port method body into a port outcome: enforce the deadline, classify
 * the failure, carry the typed value through, and emit exactly one telemetry
 * event. The outreach executor's accepted outcome names an external ID, so
 * the value is carried beside it and reattached here.
 */
export function createInstantlyCallRunner(
  options: InstantlyCallRunnerOptions,
): InstantlyCallRunner {
  const now = options.now ?? Date.now;

  return async (method, context, run) => {
    const startedAt = now();
    const trace = createCallTrace();
    let captured:
      Readonly<{ value: Awaited<ReturnType<typeof run>> }> | undefined;

    const outcome = await callProviderWithDeadline(
      context,
      async (signal) => {
        const value = await withProviderCall(
          trace,
          () => run(signal, trace),
          method === "placeDomainOrder",
        );
        captured = Object.freeze({ value });
      },
      () => Object.freeze({ externalId: null, outcome: "accepted" as const }),
      { now },
    );

    options.telemetry.record(
      Object.freeze({
        code:
          outcome.outcome === "rejected"
            ? outcome.errorCode
            : outcome.outcome === "ambiguous"
              ? outcome.reasonCode
              : null,
        correlationId: context.correlationId,
        durationBucket: bucketDuration(now() - startedAt),
        method: sendingInfrastructureCallNames[method],
        outcome: outcome.outcome,
        provider: "instantly",
        statusBucket: trace.statusBucket,
        unknownEnumCount: trace.unknownEnumCount(),
      }),
    );

    if (outcome.outcome !== "accepted") {
      return outcome;
    }
    if (captured === undefined) {
      throw new Error("Instantly call accepted without a value");
    }
    return Object.freeze({
      outcome: "accepted" as const,
      value: captured.value,
    });
  };
}
