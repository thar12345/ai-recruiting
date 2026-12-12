import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";

import {
  publicJobDescriptionResolutionFailure,
  type JobDescriptionResolutionErrorCode,
  type JobDescriptionSourceFamily,
  type PublicJobDescriptionResolution,
  type PublicJobDescriptionResolverPort,
  type ResolvedPublicJobDescription,
  type ResolvePublicJobDescriptionInput,
} from "@provena/application";

import {
  JD_CONNECT_DEADLINE_MS,
  JD_EXTRACTOR_VERSION,
  JD_MAX_COMPRESSED_BYTES,
  JD_MAX_DECOMPRESSED_BYTES,
  JD_MAX_REDIRECTS,
  JD_NOTION_MAX_CHUNKS,
  JD_NOTION_REQUEST_HEADERS,
  JD_REQUEST_HEADERS,
  JD_TOTAL_DEADLINE_MS,
} from "./constants.ts";
import { addressesMatch, isPublicAddress } from "./destination-policy.ts";
import {
  extractHtml,
  extractPlainText,
  looksLikeGoogleLoginResponse,
} from "./extract-content.ts";
import {
  isSafeJdExtractionFailure,
  SafeJdExtractionFailure,
  type JdDnsResolver,
  type JdExtractionDurationBucket,
  type JdExtractionSizeBucket,
  type JdExtractionTelemetry,
  type JdHttpResponse,
  type JdHttpsTransport,
  type ResolvedAddress,
} from "./internal-types.ts";
import {
  buildLoadPageChunkBody,
  mergeNotionBlocks,
  parseLoadPageChunkResponse,
  readablePageBlock,
  recordMapToText,
  type NotionBlocks,
  type NotionCursorStack,
} from "./notion.ts";
import {
  nodeHttpsTransport,
  systemJdDnsResolver,
} from "./node-https-transport.ts";
import {
  readResponseBody,
  type BodyMeasurements,
} from "./read-response-body.ts";
import {
  prepareInitialJdSource,
  prepareRedirectUrl,
  type PreparedNotionJdSource,
} from "./url-policy.ts";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

type ResolverDependencies = Readonly<{
  dnsResolver: JdDnsResolver;
  monotonicNow: () => number;
  now: () => Date;
  telemetry?: JdExtractionTelemetry;
  transport: JdHttpsTransport;
}>;

type PublicResolverOptions = Readonly<{
  telemetry?: JdExtractionTelemetry;
}>;

function durationBucket(durationMs: number): JdExtractionDurationBucket {
  if (durationMs < 100) return "lt_100ms";
  if (durationMs < 500) return "lt_500ms";
  if (durationMs < 2_000) return "lt_2s";
  if (durationMs < JD_TOTAL_DEADLINE_MS) return "lt_10s";
  return "deadline_or_more";
}

function sizeBucket(bytes: number, limit: number): JdExtractionSizeBucket {
  if (bytes === 0) return "none";
  if (bytes > limit) return "over_limit";
  if (bytes < 16 * 1_024) return "lt_16kib";
  if (bytes < 256 * 1_024) return "lt_256kib";
  return "up_to_2mib";
}

function totalDeadlineReached(
  dependencies: ResolverDependencies,
  startedAt: number,
  signal: AbortSignal,
): boolean {
  return (
    signal.aborted ||
    dependencies.monotonicNow() - startedAt >= JD_TOTAL_DEADLINE_MS
  );
}

function recordTelemetry(
  telemetry: JdExtractionTelemetry | undefined,
  event: Parameters<JdExtractionTelemetry["record"]>[0],
): void {
  if (telemetry === undefined) return;
  try {
    telemetry.record(Object.freeze(event));
  } catch {
    // Resolution must not become dependent on best-effort telemetry delivery.
  }
}

function awaitAbortable<T>(
  promise: Promise<T>,
  signal: AbortSignal,
  disposeLateResult?: (value: T) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      reject(new SafeJdExtractionFailure("timeout"));
    };

    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }

    promise.then(
      (value) => {
        if (settled) {
          disposeLateResult?.(value);
          return;
        }
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function resolvePinnedAddress(
  dnsResolver: JdDnsResolver,
  hostname: string,
  signal: AbortSignal,
): Promise<ResolvedAddress> {
  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await awaitAbortable(dnsResolver.lookup(hostname), signal);
  } catch (error) {
    if (signal.aborted) throw new SafeJdExtractionFailure("timeout");
    if (isSafeJdExtractionFailure(error)) throw error;
    throw new SafeJdExtractionFailure("extraction_failed");
  }

  const address = addresses[0];
  if (
    address === undefined ||
    addresses.some((candidate) => !isPublicAddress(candidate))
  ) {
    throw new SafeJdExtractionFailure("blocked_destination");
  }
  return address;
}

async function requestPinned(
  dependencies: ResolverDependencies,
  url: URL,
  signal: AbortSignal,
  headers: Readonly<Record<string, string>>,
  body?: Readonly<{ bytes: Uint8Array }>,
): Promise<JdHttpResponse> {
  const address = await resolvePinnedAddress(
    dependencies.dnsResolver,
    url.hostname,
    signal,
  );
  let response: JdHttpResponse;

  try {
    response = await awaitAbortable(
      dependencies.transport.request(
        Object.freeze({
          address,
          connectDeadlineMs: JD_CONNECT_DEADLINE_MS,
          headers,
          signal,
          url,
          ...(body === undefined ? {} : { body }),
        }),
      ),
      signal,
      (lateResponse) => lateResponse.close(),
    );
  } catch (error) {
    if (signal.aborted) throw new SafeJdExtractionFailure("timeout");
    if (isSafeJdExtractionFailure(error)) throw error;
    throw new SafeJdExtractionFailure("extraction_failed");
  }

  if (!addressesMatch(address, response.connectedAddress)) {
    response.close();
    throw new SafeJdExtractionFailure("blocked_destination");
  }
  return response;
}

function normalizedMimeType(response: JdHttpResponse): string {
  const contentType = response.headers["content-type"];
  if (contentType === undefined) {
    throw new SafeJdExtractionFailure("unsupported_mime");
  }

  const [rawMimeType = "", ...rawParameters] = contentType.split(";");
  let charsetSeen = false;
  for (const rawParameter of rawParameters) {
    const separatorIndex = rawParameter.indexOf("=");
    const name = (
      separatorIndex === -1
        ? rawParameter
        : rawParameter.slice(0, separatorIndex)
    )
      .trim()
      .toLowerCase();
    if (name !== "charset") continue;

    if (separatorIndex === -1 || charsetSeen) {
      throw new SafeJdExtractionFailure("unsupported_mime");
    }
    charsetSeen = true;
    const rawValue = rawParameter
      .slice(separatorIndex + 1)
      .trim()
      .toLowerCase();
    const value = rawValue.replace(/^"(.*)"$/u, "$1");
    if (value !== "utf-8" && value !== "utf8") {
      throw new SafeJdExtractionFailure("unsupported_mime");
    }
  }

  return rawMimeType.trim().toLowerCase();
}

async function resolveResponse(
  dependencies: ResolverDependencies,
  initialRequestUrl: URL,
  sourceFamily: JobDescriptionSourceFamily,
  signal: AbortSignal,
  measurements: BodyMeasurements,
): Promise<
  Readonly<{
    sourceKind: ResolvedPublicJobDescription["sourceKind"];
    text: string;
  }>
> {
  let requestUrl = initialRequestUrl;
  const visited = new Set([requestUrl.href]);

  for (let redirects = 0; ; redirects += 1) {
    const response = await requestPinned(
      dependencies,
      requestUrl,
      signal,
      JD_REQUEST_HEADERS,
    );

    if (REDIRECT_STATUSES.has(response.statusCode)) {
      const location = response.headers.location;
      response.close();
      if (redirects >= JD_MAX_REDIRECTS || location === undefined) {
        throw new SafeJdExtractionFailure("redirect_limit");
      }

      const nextUrl = prepareRedirectUrl(location, requestUrl, sourceFamily);
      if (visited.has(nextUrl.href)) {
        throw new SafeJdExtractionFailure("redirect_limit");
      }
      visited.add(nextUrl.href);
      requestUrl = nextUrl;
      continue;
    }

    if (response.statusCode !== 200) {
      response.close();
      throw new SafeJdExtractionFailure("http_status");
    }

    let mimeType: string;
    try {
      mimeType = normalizedMimeType(response);
    } catch (error) {
      response.close();
      throw error;
    }
    if (
      mimeType !== "application/xhtml+xml" &&
      mimeType !== "text/html" &&
      mimeType !== "text/plain"
    ) {
      response.close();
      throw new SafeJdExtractionFailure("unsupported_mime");
    }

    const body = await awaitAbortable(
      readResponseBody(response, signal, measurements),
      signal,
    );
    if (sourceFamily === "google_docs" && looksLikeGoogleLoginResponse(body)) {
      throw new SafeJdExtractionFailure("login_required");
    }
    if (sourceFamily === "google_docs") {
      if (mimeType !== "text/plain") {
        throw new SafeJdExtractionFailure("extraction_failed");
      }
      return extractPlainText(body);
    }

    return mimeType === "text/plain"
      ? extractPlainText(body)
      : extractHtml(body);
  }
}

async function resolveNotionPage(
  dependencies: ResolverDependencies,
  source: PreparedNotionJdSource,
  signal: AbortSignal,
  measurements: BodyMeasurements,
): Promise<
  Readonly<{
    sourceKind: ResolvedPublicJobDescription["sourceKind"];
    text: string;
  }>
> {
  const blocks: NotionBlocks = new Map();
  let cursorStack: NotionCursorStack = [];

  for (
    let chunkNumber = 0;
    chunkNumber < JD_NOTION_MAX_CHUNKS;
    chunkNumber += 1
  ) {
    const response = await requestPinned(
      dependencies,
      source.apiUrl,
      signal,
      JD_NOTION_REQUEST_HEADERS,
      {
        bytes: buildLoadPageChunkBody(source.pageId, cursorStack, chunkNumber),
      },
    );

    if (response.statusCode === 401 || response.statusCode === 403) {
      response.close();
      throw new SafeJdExtractionFailure("login_required");
    }
    if (response.statusCode !== 200) {
      response.close();
      throw new SafeJdExtractionFailure("http_status");
    }

    let mimeType: string;
    try {
      mimeType = normalizedMimeType(response);
    } catch (error) {
      response.close();
      throw error;
    }
    if (mimeType !== "application/json") {
      response.close();
      throw new SafeJdExtractionFailure("unsupported_mime");
    }

    const body = await awaitAbortable(
      readResponseBody(response, signal, measurements),
      signal,
    );
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      throw new SafeJdExtractionFailure("extraction_failed");
    }

    const chunk = parseLoadPageChunkResponse(json);
    mergeNotionBlocks(blocks, chunk.blocks);
    if (chunkNumber === 0) readablePageBlock(source.pageId, blocks);

    if (chunk.cursorStack.length === 0) {
      return extractPlainText(recordMapToText(source.pageId, blocks));
    }
    cursorStack = chunk.cursorStack;
  }

  throw new SafeJdExtractionFailure("too_large");
}

export function createJdExtractionResolver(
  dependencies: ResolverDependencies,
): PublicJobDescriptionResolverPort {
  return Object.freeze({
    async resolve(
      input: ResolvePublicJobDescriptionInput,
    ): Promise<PublicJobDescriptionResolution> {
      const startedAt = dependencies.monotonicNow();
      const controller = new AbortController();
      const totalTimer = setTimeout(
        () => controller.abort(),
        JD_TOTAL_DEADLINE_MS,
      );
      totalTimer.unref();
      let sourceFamily: JobDescriptionSourceFamily | "unsupported" =
        "unsupported";
      let outcome: "success" | JobDescriptionResolutionErrorCode = "success";
      const measurements: BodyMeasurements = {
        compressedBytes: 0,
        decodedBytes: 0,
      };

      try {
        const source = prepareInitialJdSource(input.sourceUrl);
        sourceFamily = source.sourceFamily;
        const extracted =
          source.sourceFamily === "notion"
            ? await resolveNotionPage(
                dependencies,
                source,
                controller.signal,
                measurements,
              )
            : await resolveResponse(
                dependencies,
                source.requestUrl,
                source.sourceFamily,
                controller.signal,
                measurements,
              );
        const contentChecksum = createHash("sha256")
          .update(extracted.text, "utf8")
          .digest("hex");
        if (totalDeadlineReached(dependencies, startedAt, controller.signal)) {
          throw new SafeJdExtractionFailure("timeout");
        }
        const value = Object.freeze({
          canonicalSourceUrl: source.canonicalSourceUrl,
          contentChecksum,
          contentClassification: "untrusted_public_job_description" as const,
          extractorVersion: JD_EXTRACTOR_VERSION,
          retrievedAt: dependencies.now().toISOString(),
          sourceFamily: source.sourceFamily,
          sourceKind: extracted.sourceKind,
          text: extracted.text,
        } satisfies ResolvedPublicJobDescription);
        return Object.freeze({ ok: true as const, value });
      } catch (error) {
        outcome = totalDeadlineReached(
          dependencies,
          startedAt,
          controller.signal,
        )
          ? "timeout"
          : isSafeJdExtractionFailure(error)
            ? error.code
            : "extraction_failed";
        return publicJobDescriptionResolutionFailure(
          outcome,
          input.correlationId,
        );
      } finally {
        clearTimeout(totalTimer);
        recordTelemetry(dependencies.telemetry, {
          compressedSizeBucket: sizeBucket(
            measurements.compressedBytes,
            JD_MAX_COMPRESSED_BYTES,
          ),
          correlationId: input.correlationId,
          decodedSizeBucket: sizeBucket(
            measurements.decodedBytes,
            JD_MAX_DECOMPRESSED_BYTES,
          ),
          durationBucket: durationBucket(
            dependencies.monotonicNow() - startedAt,
          ),
          extractorVersion: JD_EXTRACTOR_VERSION,
          outcome,
          sourceFamily,
        });
      }
    },
  });
}

export function createPublicJobDescriptionResolver(
  options: PublicResolverOptions = {},
): PublicJobDescriptionResolverPort {
  return createJdExtractionResolver({
    dnsResolver: systemJdDnsResolver,
    monotonicNow: () => performance.now(),
    now: () => new Date(),
    ...(options.telemetry === undefined
      ? {}
      : { telemetry: options.telemetry }),
    transport: nodeHttpsTransport,
  });
}

export type { PublicResolverOptions };
