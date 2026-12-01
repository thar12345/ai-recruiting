import "server-only";

import type {
  McpClientMetadataFetchFailure,
  McpClientMetadataFetcher,
  McpClientMetadataFetchResult,
} from "@provena/application";

import { isPublicAddress } from "../jd-extraction/destination-policy.ts";
import {
  isSafeJdExtractionFailure,
  type JdDnsResolver,
  type JdHttpResponse,
  type JdHttpsTransport,
} from "../jd-extraction/internal-types.ts";
import {
  nodeHttpsTransport,
  systemJdDnsResolver,
} from "../jd-extraction/node-https-transport.ts";

const maximumDocumentBytes = 16 * 1024;
const connectDeadlineMs = 2_000;
const totalDeadlineMs = 5_000;

const failure = (
  reason: McpClientMetadataFetchFailure,
): McpClientMetadataFetchResult => Object.freeze({ ok: false, reason });

/** Only a plain https URL on the default port, with no credentials. */
function fetchableUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  return url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    (url.port === "" || url.port === "443")
    ? url
    : null;
}

function isJsonUtf8(contentType: string | undefined): boolean {
  if (contentType === undefined) return false;
  const [type, ...parameters] = contentType
    .split(";")
    .map((part) => part.trim().toLowerCase());
  return (
    type === "application/json" &&
    parameters.every(
      (parameter) =>
        parameter === "charset=utf-8" || parameter === 'charset="utf-8"',
    )
  );
}

/** Settles with `promise`, or rejects when `signal` aborts, so a stalled lookup cannot outlast the deadline. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new Error("aborted"));
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

async function readDocument(
  response: JdHttpResponse,
  signal: AbortSignal,
): Promise<McpClientMetadataFetchResult> {
  const encoding = response.headers["content-encoding"]?.trim().toLowerCase();
  if (encoding !== undefined && encoding !== "" && encoding !== "identity") {
    return failure("unsupported_type");
  }
  const declared = response.headers["content-length"];
  if (
    declared !== undefined &&
    /^\d+$/u.test(declared) &&
    Number(declared) > maximumDocumentBytes
  ) {
    return failure("too_large");
  }
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    for await (const chunk of response.body) {
      received += chunk.byteLength;
      if (received > maximumDocumentBytes) return failure("too_large");
      chunks.push(chunk);
    }
  } catch {
    return failure(signal.aborted ? "timeout" : "fetch_failed");
  }
  let document: unknown;
  try {
    document = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch {
    return failure("invalid_json");
  }
  return Object.freeze({ ok: true, document });
}

/**
 * Reads a client's metadata document, the one public fetch that a stranger's
 * URL can start. The connection is pinned to a public address resolved once,
 * over the same destination policy and transport as job description links.
 * A redirect is a failure, never followed, so a document cannot move to
 * another host. Only a 200 with a UTF-8 JSON body of at most 16 KiB counts.
 */
export function createMcpClientMetadataFetcher(
  options: Readonly<{
    resolver?: JdDnsResolver;
    transport?: JdHttpsTransport;
  }> = {},
): McpClientMetadataFetcher {
  const resolver = options.resolver ?? systemJdDnsResolver;
  const transport = options.transport ?? nodeHttpsTransport;

  async function fetchDocument(
    documentUrl: string,
  ): Promise<McpClientMetadataFetchResult> {
    const url = fetchableUrl(documentUrl);
    if (url === null) return failure("blocked_destination");
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), totalDeadlineMs);
    try {
      let addresses;
      try {
        addresses = await abortable(
          resolver.lookup(url.hostname),
          controller.signal,
        );
      } catch (error) {
        return failure(
          isSafeJdExtractionFailure(error) &&
            error.code === "blocked_destination"
            ? "blocked_destination"
            : controller.signal.aborted
              ? "timeout"
              : "fetch_failed",
        );
      }
      const address = addresses[0];
      if (address === undefined) return failure("fetch_failed");
      if (!addresses.every(isPublicAddress)) {
        return failure("blocked_destination");
      }
      let response: JdHttpResponse;
      try {
        response = await transport.request({
          address,
          connectDeadlineMs,
          headers: {
            accept: "application/json",
            "accept-encoding": "identity",
          },
          signal: controller.signal,
          url,
        });
      } catch (error) {
        return failure(
          isSafeJdExtractionFailure(error) &&
            error.code === "blocked_destination"
            ? "blocked_destination"
            : controller.signal.aborted ||
                (isSafeJdExtractionFailure(error) && error.code === "timeout")
              ? "timeout"
              : "fetch_failed",
        );
      }
      const closeOnAbort = (): void => response.close();
      controller.signal.addEventListener("abort", closeOnAbort, { once: true });
      try {
        if (response.statusCode !== 200) return failure("http_status");
        if (!isJsonUtf8(response.headers["content-type"])) {
          return failure("unsupported_type");
        }
        return await readDocument(response, controller.signal);
      } finally {
        controller.signal.removeEventListener("abort", closeOnAbort);
        response.close();
      }
    } finally {
      clearTimeout(deadline);
    }
  }

  return Object.freeze({ fetch: fetchDocument });
}
