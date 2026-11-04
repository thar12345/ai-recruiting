import "server-only";

import type {
  ExaCallOutcome,
  SourcingRunSearchCallContext,
  SourcingRunSearchErrorCode,
} from "@provena/application";
import { unknownExaCallMetadata } from "@provena/application";

import {
  BodySizeLimitError,
  DeadlineError,
  MalformedBodyError,
  readJson,
} from "../crust/http.ts";
import {
  exaHttpFailure,
  exaOutcomeFromInterpreted,
  exaSearchResponseByteLimit,
  exaSearchUrl,
  readExaRetryAfterMs,
  type ExaInterpretedResponse,
} from "./contract.ts";

export type ExaTransportOptions = Readonly<{
  /** Already trimmed and non-empty; the factories fail closed before this. */
  apiKey: string;
  fetchApi: typeof fetch;
  now: () => number;
}>;

const exaCallTimeoutMaximumMs = 30_000;

type ExaPostOutcome =
  | Readonly<{ kind: "ok"; body: unknown }>
  | Readonly<{
      kind: "failed";
      errorCode: SourcingRunSearchErrorCode;
      retryable: boolean;
      retryAfterMs: number | null;
      dispatched: boolean;
    }>
  | Readonly<{
      kind: "ambiguous";
      errorCode: "provider_timeout" | "provider_unavailable";
    }>;

function timeoutPromise(
  controller: AbortController,
  timeoutMs: number,
): Readonly<{ promise: Promise<never>; cancel: () => void }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    promise: new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new DeadlineError());
      }, timeoutMs);
    }),
    cancel: () => clearTimeout(timer),
  };
}

const jsonContentType = /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/iu;

/**
 * One `POST /search`. The result carries codes, a retry hint and, on success,
 * the parsed body; it never carries body text, headers, the URL or the key.
 * Any throw after dispatch is `ambiguous`: Exa documents no idempotency key.
 */
export async function postExaSearch(
  options: ExaTransportOptions,
  body: Readonly<Record<string, unknown>>,
  context: SourcingRunSearchCallContext,
): Promise<ExaPostOutcome> {
  const startedAt = options.now();
  const suppliedDeadline =
    context.deadline instanceof Date ? context.deadline.valueOf() : Number.NaN;
  const duration = Math.min(
    exaCallTimeoutMaximumMs,
    suppliedDeadline - startedAt,
  );
  if (!Number.isFinite(startedAt) || !(duration > 0))
    return {
      kind: "failed",
      errorCode: "provider_timeout",
      retryable: false,
      retryAfterMs: null,
      dispatched: false,
    };

  const controller = new AbortController();
  const timeout = timeoutPromise(controller, duration);
  try {
    const response = await Promise.race([
      options.fetchApi(exaSearchUrl, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: {
          "x-api-key": options.apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      }),
      timeout.promise,
    ]);
    const failure = exaHttpFailure(response.status);
    if (failure !== null) {
      void response.body?.cancel().catch(() => undefined);
      return {
        kind: "failed",
        ...failure,
        retryAfterMs: readExaRetryAfterMs(response.headers),
        dispatched: true,
      };
    }
    const contentType = response.headers.get("content-type");
    if (contentType === null || !jsonContentType.test(contentType)) {
      void response.body?.cancel().catch(() => undefined);
      return {
        kind: "failed",
        errorCode: "provider_response_malformed",
        retryable: false,
        retryAfterMs: null,
        dispatched: true,
      };
    }
    return {
      kind: "ok",
      body: await Promise.race([
        readJson(response, controller.signal, exaSearchResponseByteLimit),
        timeout.promise,
      ]),
    };
  } catch (error) {
    if (error instanceof BodySizeLimitError)
      return {
        kind: "failed",
        errorCode: "provider_response_oversized",
        retryable: false,
        retryAfterMs: null,
        dispatched: true,
      };
    if (error instanceof MalformedBodyError)
      return {
        kind: "failed",
        errorCode: "provider_response_malformed",
        retryable: false,
        retryAfterMs: null,
        dispatched: true,
      };
    return {
      kind: "ambiguous",
      errorCode:
        controller.signal.aborted || error instanceof DeadlineError
          ? "provider_timeout"
          : "provider_unavailable",
    };
  } finally {
    timeout.cancel();
    controller.abort();
  }
}

/** Dispatch one validated request and project the outcome onto the port union. */
export async function runExaSearch<Value>(
  options: ExaTransportOptions,
  body: Readonly<Record<string, unknown>>,
  context: SourcingRunSearchCallContext,
  interpret: (body: unknown) => ExaInterpretedResponse<Value>,
): Promise<ExaCallOutcome<Value>> {
  const posted = await postExaSearch(options, body, context);
  if (posted.kind === "ambiguous")
    return {
      outcome: "ambiguous",
      errorCode: posted.errorCode,
      dispatched: true,
      metadata: unknownExaCallMetadata,
    };
  if (posted.kind === "failed")
    return {
      outcome: "failed",
      errorCode: posted.errorCode,
      retryable: posted.retryable,
      dispatched: posted.dispatched,
      metadata: {
        ...unknownExaCallMetadata,
        retryAfterMs: posted.retryAfterMs,
      },
    };
  return exaOutcomeFromInterpreted(interpret(posted.body));
}
