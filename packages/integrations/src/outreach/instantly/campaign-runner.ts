import { RequiredError, ResponseError } from "@instantlyai/sdk";
import type {
  ProviderCallContext,
  SendingDispatchBoundary,
  SendingCampaignMethod,
  SendingCampaignResult,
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
  type InstantlyTelemetryEvent,
  type UnknownEnumTally,
} from "./telemetry.ts";

export type InstantlyCampaignTelemetryEvent = Omit<
  InstantlyTelemetryEvent,
  "method"
> &
  Readonly<{ method: SendingCampaignMethod }>;
export type InstantlyCampaignTelemetry = Readonly<{
  record: (event: InstantlyCampaignTelemetryEvent) => void;
}>;
export type CampaignRunner = <T>(
  method: SendingCampaignMethod,
  mutation: boolean,
  context: ProviderCallContext,
  run: (signal: AbortSignal, tally: UnknownEnumTally) => Promise<T>,
  dispatchBoundary?: SendingDispatchBoundary,
) => Promise<SendingCampaignResult<T>>;

const invalid = () =>
  new ProviderCallError("provider_request_invalid", {
    kind: "invalid_request",
    retryAfterMs: null,
    retryable: false,
    status: null,
  });
class MalformedResponse extends Error {
  constructor() {
    super("provider_response_malformed");
  }
}
export function requestValue<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw invalid();
  return parsed.data;
}
export function responseValue<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new MalformedResponse();
  return parsed.data;
}
export function refuseResponse(): never {
  throw new MalformedResponse();
}

// Retry-After is delay-seconds or HTTP-date (RFC 9110 sections 10.2.3/5.6.7).
// Date.parse alone also accepts malformed numeric delays as calendar dates.
function retryDelay(header: string | null, receivedAt: number): number | null {
  if (header === null) return null;
  if (/^\d+$/u.test(header)) {
    const milliseconds = Number(header) * 1_000;
    return Number.isSafeInteger(milliseconds) ? milliseconds : null;
  }
  let normalized = header;
  const obsolete =
    /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/u.exec(
      header,
    );
  const asctime =
    /^([A-Z][a-z]{2}) ([A-Z][a-z]{2}) ([ \d]\d) (\d{2}:\d{2}:\d{2}) (\d{4})$/u.exec(
      header,
    );
  if (obsolete !== null) {
    const [, weekday = "", day = "", month = "", shortYear = "", time = ""] =
      obsolete;
    const currentYear = new Date(receivedAt).getUTCFullYear();
    let year = Math.floor(currentYear / 100) * 100 + Number(shortYear);
    const futureBoundary = new Date(receivedAt);
    futureBoundary.setUTCFullYear(currentYear + 50);
    if (
      Date.parse(`${day} ${month} ${String(year)} ${time} GMT`) >
      futureBoundary.getTime()
    )
      year -= 100;
    normalized = `${weekday.slice(0, 3)}, ${day} ${month} ${String(year)} ${time} GMT`;
  } else if (asctime !== null) {
    const [, weekday = "", month = "", day = "", time = "", year = ""] =
      asctime;
    normalized = `${weekday}, ${day.trim().padStart(2, "0")} ${month} ${year} ${time} GMT`;
  }
  if (
    !/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/u.test(
      normalized,
    )
  )
    return null;
  const timestamp = Date.parse(normalized);
  // Date.parse normalizes impossible dates; never turn one into a cooldown.
  if (
    !Number.isFinite(timestamp) ||
    new Date(timestamp).toUTCString() !== normalized
  )
    return null;
  const milliseconds = Math.max(0, timestamp - receivedAt);
  return Number.isSafeInteger(milliseconds) ? milliseconds : null;
}

/** Campaign mutations have no transport retry. A malformed 2xx or server failure
 * cannot prove absence of the effect and must be reconciled by its durable owner. */
export function createCampaignRunner(
  options: Readonly<{
    now?: () => number;
    telemetry: InstantlyCampaignTelemetry;
  }>,
): CampaignRunner {
  const now = options.now ?? Date.now;
  return async (method, mutation, context, run, dispatchBoundary) => {
    const started = now();
    const trace = createCallTrace();
    let retryAfterMs: number | null = null;
    if (dispatchBoundary !== undefined) {
      if (context.deadline.getTime() <= now()) {
        options.telemetry.record(
          Object.freeze({
            code: "provider_deadline_expired_before_call",
            correlationId: context.correlationId,
            durationBucket: bucketDuration(now() - started),
            method,
            outcome: "not_dispatched",
            provider: "instantly",
            statusBucket: trace.statusBucket,
            unknownEnumCount: trace.unknownEnumCount(),
          }),
        );
        return Object.freeze({
          outcome: "not_dispatched",
          reasonCode: "provider_deadline_expired_before_call",
        });
      }
      const boundary = await dispatchBoundary();
      if (
        typeof boundary !== "object" ||
        boundary === null ||
        boundary.outcome !== "marked"
      ) {
        const reasonCode =
          typeof boundary === "object" &&
          boundary !== null &&
          boundary.outcome === "not_started" &&
          typeof boundary.reasonCode === "string" &&
          boundary.reasonCode.length > 0
            ? boundary.reasonCode
            : "dispatch_boundary_invalid";
        options.telemetry.record(
          Object.freeze({
            code: reasonCode,
            correlationId: context.correlationId,
            durationBucket: bucketDuration(now() - started),
            method,
            outcome: "not_dispatched",
            provider: "instantly",
            statusBucket: trace.statusBucket,
            unknownEnumCount: trace.unknownEnumCount(),
          }),
        );
        return Object.freeze({
          outcome: "not_dispatched",
          reasonCode,
        });
      }
    }
    let captured:
      Readonly<{ value: Awaited<ReturnType<typeof run>> }> | undefined;
    const outcome = await callProviderWithDeadline(
      context,
      async (signal) => {
        let abort: (() => void) | undefined;
        try {
          const aborted = new Promise<never>((_resolve, reject) => {
            abort = () => reject(new Error("provider_call_aborted"));
            signal.addEventListener("abort", abort, { once: true });
          });
          const value = await Promise.race([run(signal, trace), aborted]);
          trace.statusBucket = "http_2xx";
          captured = Object.freeze({ value });
        } catch (error: unknown) {
          if (error instanceof RequiredError) throw invalid();
          if (error instanceof ResponseError) {
            const status = error.response.status;
            trace.statusBucket = bucketHttpStatus(status);
            if (mutation && (status >= 500 || status === 408))
              throw new Error("provider_mutation_unconfirmed");
            const header = error.response.headers.get("retry-after");
            const details = Object.freeze({
              ...classifyProviderHttpStatus(status),
              retryAfterMs: retryDelay(header, now()),
            });
            retryAfterMs = details.retryAfterMs;
            throw new ProviderCallError(
              `provider_http_${String(status)}`,
              details,
            );
          }
          if (
            error instanceof MalformedResponse ||
            error instanceof SyntaxError
          ) {
            trace.statusBucket = "http_2xx";
            if (mutation) throw new Error("provider_mutation_unconfirmed");
            throw new ProviderCallError("provider_response_malformed", {
              kind: "permanent",
              retryAfterMs: null,
              retryable: false,
              status: null,
            });
          }
          throw error;
        } finally {
          if (abort !== undefined) signal.removeEventListener("abort", abort);
        }
      },
      () => ({ outcome: "accepted", externalId: null }),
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
        durationBucket: bucketDuration(now() - started),
        method,
        outcome: outcome.outcome,
        provider: "instantly",
        statusBucket: trace.statusBucket,
        unknownEnumCount: trace.unknownEnumCount(),
      }),
    );
    if (outcome.outcome !== "accepted") {
      return outcome.outcome === "rejected"
        ? Object.freeze({ ...outcome, retryAfterMs })
        : outcome;
    }
    if (captured === undefined) throw new Error("provider_result_missing");
    return Object.freeze({ outcome: "accepted", value: captured.value });
  };
}
