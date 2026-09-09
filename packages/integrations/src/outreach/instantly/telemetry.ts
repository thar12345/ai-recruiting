import type { SendingInfrastructureCallName } from "@provena/application";

/**
 * What a call is allowed to leave behind. Every value is a control token, a
 * UUID, or a small integer, so a sink can write the event to a log line or a
 * trace attribute without a redaction step; the shape is checked against the
 * personal-data allowlist in the adapter tests. A body, a header, a query
 * string, an address, a name, or the key never reaches this type.
 */
export type InstantlyStatusBucket =
  "http_2xx" | "http_4xx" | "http_5xx" | "no_response";

export type InstantlyDurationBucket =
  "ge_10s" | "lt_100ms" | "lt_10s" | "lt_2s" | "lt_500ms";

export type InstantlyTelemetryEvent = Readonly<{
  /** The rejection/pre-dispatch code or ambiguity reason; null when accepted. */
  code: string | null;
  correlationId: string;
  durationBucket: InstantlyDurationBucket;
  method: SendingInfrastructureCallName;
  outcome: "accepted" | "ambiguous" | "not_dispatched" | "rejected";
  provider: "instantly";
  statusBucket: InstantlyStatusBucket;
  /** Provider enum values the mapping did not recognize and folded to a safe variant. */
  unknownEnumCount: number;
}>;

export interface InstantlyTelemetry {
  readonly record: (event: InstantlyTelemetryEvent) => void;
}

/** The part of a call's trace that the enum mapping is allowed to touch. */
export type UnknownEnumTally = Readonly<{ noteUnknown: () => void }>;

/**
 * Per-call mutable state shared between the transport wrapper, which learns
 * the HTTP outcome, and the mapping, which learns about unrecognized enums.
 * One is created per call so concurrent calls on one client never share it.
 */
export type InstantlyCallTrace = UnknownEnumTally & {
  statusBucket: InstantlyStatusBucket;
  readonly unknownEnumCount: () => number;
};

export function createCallTrace(): InstantlyCallTrace {
  let unknownEnums = 0;
  return {
    noteUnknown: () => {
      unknownEnums += 1;
    },
    statusBucket: "no_response",
    unknownEnumCount: () => unknownEnums,
  };
}

export function bucketHttpStatus(status: number): InstantlyStatusBucket {
  if (status >= 500) {
    return "http_5xx";
  }
  if (status >= 400) {
    return "http_4xx";
  }
  return "http_2xx";
}

export function bucketDuration(elapsedMs: number): InstantlyDurationBucket {
  if (elapsedMs < 100) {
    return "lt_100ms";
  }
  if (elapsedMs < 500) {
    return "lt_500ms";
  }
  if (elapsedMs < 2_000) {
    return "lt_2s";
  }
  if (elapsedMs < 10_000) {
    return "lt_10s";
  }
  return "ge_10s";
}
