import type {
  JobDescriptionResolutionErrorCode,
  JobDescriptionSourceFamily,
} from "@provena/application";

export type ResolvedAddress = Readonly<{
  address: string;
  family: 4 | 6;
}>;

export interface JdDnsResolver {
  readonly lookup: (hostname: string) => Promise<readonly ResolvedAddress[]>;
}

export type PinnedHttpsRequest = Readonly<{
  address: ResolvedAddress;
  body?: Readonly<{ bytes: Uint8Array }>;
  connectDeadlineMs: number;
  headers: Readonly<Record<string, string>>;
  signal: AbortSignal;
  url: URL;
}>;

export type JdHttpResponse = Readonly<{
  body: AsyncIterable<Uint8Array>;
  close: () => void;
  connectedAddress: string;
  headers: Readonly<Record<string, string | undefined>>;
  statusCode: number;
}>;

export interface JdHttpsTransport {
  readonly request: (request: PinnedHttpsRequest) => Promise<JdHttpResponse>;
}

export type JdExtractionDurationBucket =
  "deadline_or_more" | "lt_100ms" | "lt_10s" | "lt_2s" | "lt_500ms";

export type JdExtractionSizeBucket =
  "none" | "lt_16kib" | "lt_256kib" | "over_limit" | "up_to_2mib";

export type JdExtractionTelemetryEvent = Readonly<{
  compressedSizeBucket: JdExtractionSizeBucket;
  correlationId: string;
  decodedSizeBucket: JdExtractionSizeBucket;
  durationBucket: JdExtractionDurationBucket;
  extractorVersion: "jd-extraction-v1";
  outcome: "success" | JobDescriptionResolutionErrorCode;
  sourceFamily: JobDescriptionSourceFamily | "unsupported";
}>;

export interface JdExtractionTelemetry {
  readonly record: (event: JdExtractionTelemetryEvent) => void;
}

export class SafeJdExtractionFailure extends Error {
  readonly code: JobDescriptionResolutionErrorCode;

  constructor(code: JobDescriptionResolutionErrorCode) {
    super(`JD extraction failed: ${code}`);
    this.name = "SafeJdExtractionFailure";
    this.code = code;
  }
}

export function isSafeJdExtractionFailure(
  error: unknown,
): error is SafeJdExtractionFailure {
  return error instanceof SafeJdExtractionFailure;
}
