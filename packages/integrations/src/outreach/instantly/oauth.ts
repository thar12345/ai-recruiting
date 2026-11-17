import "server-only";

import { ResponseError } from "@instantlyai/sdk";
import { z } from "zod";
import type {
  MailboxOAuthPort,
  MailboxOAuthResult,
  MailboxOAuthContext,
} from "@provena/application";

import {
  callProviderWithDeadline,
  classifyProviderHttpStatus,
  ProviderCallError,
} from "../execution.ts";
import { createInstantlyClient, type InstantlyFetch } from "./client.ts";
import {
  oauthSessionIdSchema,
  parseOAuthSession,
  parseOAuthStatus,
  readOAuthJson,
} from "./oauth-response.ts";
import { parseInstantlyRetryAfter } from "./retry-after.ts";
import {
  bucketDuration,
  bucketHttpStatus,
  type InstantlyDurationBucket,
  type InstantlyStatusBucket,
} from "./telemetry.ts";

type OAuthMethod = "initialize_google_oauth" | "consume_oauth_status";

export type InstantlyMailboxOAuthTelemetryEvent = Readonly<{
  code: string | null;
  correlationId: string;
  durationBucket: InstantlyDurationBucket;
  method: OAuthMethod;
  outcome: "accepted" | "ambiguous" | "rejected";
  provider: "instantly";
  statusBucket: InstantlyStatusBucket;
}>;

export type InstantlyMailboxOAuthOptions = Readonly<{
  apiKey?: string;
  executionEnabled: boolean;
  fetchApi: InstantlyFetch;
  now?: () => number;
  telemetry: Readonly<{
    record: (event: InstantlyMailboxOAuthTelemetryEvent) => void;
  }>;
}>;

const unavailable = Object.freeze({
  errorCode: "provider_not_configured",
  kind: "unauthorized" as const,
  outcome: "rejected" as const,
  retryable: false,
  retryAfterMs: null,
});

const workspaceSchema = z.object({ id: z.uuid() });

async function assertMailboxWorkspace(
  client: ReturnType<typeof createInstantlyClient>,
  context: MailboxOAuthContext,
  signal: AbortSignal,
): Promise<void> {
  let workspaceId: string;
  try {
    const response = await client.workspaces.getWorkspaceRaw({
      signal,
      redirect: "error",
    });
    workspaceId = workspaceSchema.parse(
      await readOAuthJson(response.raw, signal),
    ).id;
    signal.throwIfAborted();
  } catch (error: unknown) {
    if (error instanceof ResponseError)
      void error.response.body?.cancel().catch(() => undefined);
    throw new ProviderCallError("provider_workspace_unconfirmed", {
      kind: "unauthorized",
      status: null,
      retryable: false,
      retryAfterMs: null,
    });
  }
  if (workspaceId.toLowerCase() !== context.providerWorkspaceId.toLowerCase()) {
    throw new ProviderCallError("provider_workspace_mismatch", {
      kind: "unauthorized",
      status: null,
      retryable: false,
      retryAfterMs: null,
    });
  }
}

export const unavailableMailboxOAuth: MailboxOAuthPort =
  Object.freeze<MailboxOAuthPort>({
    initializeGoogle: () => Promise.resolve(unavailable),
    consumeStatus: () => Promise.resolve(unavailable),
  });

/** One attempt per invocation; terminal status reads cannot be repeated safely. */
export function createInstantlyMailboxOAuth(
  options: InstantlyMailboxOAuthOptions,
): MailboxOAuthPort {
  const apiKey = options.apiKey?.trim();
  if (!options.executionEnabled || !apiKey) return unavailableMailboxOAuth;
  const client = createInstantlyClient({ apiKey, fetchApi: options.fetchApi });
  const now = options.now ?? Date.now;

  async function execute<T>(
    method: OAuthMethod,
    context: MailboxOAuthContext,
    requestValid: boolean,
    request: (signal: AbortSignal) => Promise<Readonly<{ raw: Response }>>,
    parse: (value: unknown) => T,
  ): Promise<MailboxOAuthResult<T>> {
    const startedAt = now();
    const remaining = context.deadline.getTime() - startedAt;
    if (
      !requestValid ||
      !z.uuid().safeParse(context.providerWorkspaceId).success ||
      !Number.isFinite(remaining) ||
      remaining <= 0
    ) {
      return Object.freeze({
        errorCode: "provider_request_invalid",
        kind: "invalid_request",
        outcome: "rejected",
        retryable: false,
        retryAfterMs: null,
      });
    }
    let captured: Readonly<{ value: T }> | undefined;
    let statusBucket: InstantlyStatusBucket = "no_response";
    let retryAfterMs: number | null = null;
    const outcome = await callProviderWithDeadline(
      {
        ...context,
        deadline: new Date(startedAt + Math.min(remaining, 10_000)),
      },
      async (signal) => {
        let abort = () => {};
        const aborted = new Promise<never>((_resolve, reject) => {
          abort = () => reject(new Error("oauth_deadline_exceeded"));
          signal.addEventListener("abort", abort, { once: true });
        });
        try {
          await Promise.race([
            (async () => {
              await assertMailboxWorkspace(client, context, signal);
              const response = await request(signal);
              statusBucket = bucketHttpStatus(response.raw.status);
              const value = parse(await readOAuthJson(response.raw, signal));
              captured = Object.freeze({ value });
            })(),
            aborted,
          ]);
        } catch (error: unknown) {
          if (error instanceof ResponseError) {
            const status = error.response.status;
            statusBucket = bucketHttpStatus(status);
            void error.response.body?.cancel().catch(() => undefined);
            if (
              status === 408 ||
              status >= 500 ||
              (method === "consume_oauth_status" && status === 404)
            ) {
              throw new Error("oauth_result_unconfirmed");
            }
            retryAfterMs = parseInstantlyRetryAfter(
              error.response.headers.get("retry-after"),
              now(),
            );
            throw new ProviderCallError(`provider_http_${String(status)}`, {
              ...classifyProviderHttpStatus(status),
              retryAfterMs,
            });
          }
          throw error;
        } finally {
          signal.removeEventListener("abort", abort);
        }
      },
      () => Object.freeze({ externalId: null, outcome: "accepted" }),
      { now },
    );

    try {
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
          method,
          outcome: outcome.outcome,
          provider: "instantly",
          statusBucket,
        }),
      );
    } catch {
      // A terminal status is consumed by this read. A telemetry failure must
      // not discard the only result the caller can persist.
    }
    if (outcome.outcome === "rejected")
      return Object.freeze({ ...outcome, retryAfterMs });
    if (outcome.outcome === "ambiguous") return outcome;
    if (captured === undefined) throw new Error("oauth_value_missing");
    return Object.freeze({ outcome: "accepted", value: captured.value });
  }

  return Object.freeze<MailboxOAuthPort>({
    initializeGoogle: (context) =>
      execute(
        "initialize_google_oauth",
        context,
        true,
        (signal) =>
          client.oauth.initGoogleOAuthRaw({ redirect: "error", signal }),
        (value) => parseOAuthSession(value, now()),
      ),
    consumeStatus: ({ sessionId }, context) =>
      execute(
        "consume_oauth_status",
        context,
        oauthSessionIdSchema.safeParse(sessionId).success,
        (signal) =>
          client.oauth.getOAuthSessionStatusRaw(
            { sessionId },
            { redirect: "error", signal },
          ),
        parseOAuthStatus,
      ),
  });
}

/** Account deletion is admitted only after Provena has fenced and drained it. */
export function createInstantlyMailboxDisconnect(
  options: InstantlyMailboxOAuthOptions,
): import("@provena/application").ClientMailboxDisconnectPort {
  const apiKey = options.apiKey?.trim();
  if (!options.executionEnabled || !apiKey)
    return { disconnectMailbox: () => Promise.resolve(unavailable) };
  const client = createInstantlyClient({ apiKey, fetchApi: options.fetchApi });
  return {
    async disconnectMailbox(email, context) {
      if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ||
        email.length > 254 ||
        !z.uuid().safeParse(context.providerWorkspaceId).success
      )
        return {
          ...unavailable,
          errorCode: "provider_request_invalid",
          kind: "invalid_request",
        };
      const outcome = await callProviderWithDeadline(
        context,
        async (signal) => {
          try {
            await assertMailboxWorkspace(client, context, signal);
            const response = await client.accounts.delete(email, {
              signal,
              redirect: "error",
            });
            if (
              response === null ||
              typeof response !== "object" ||
              typeof response.email !== "string" ||
              response.email.toLowerCase() !== email.toLowerCase()
            )
              throw new Error("mailbox_delete_unconfirmed");
          } catch (error: unknown) {
            if (error instanceof ResponseError) {
              void error.response.body?.cancel().catch(() => undefined);
              if (error.response.status === 404) return;
              if (error.response.status < 500 && error.response.status !== 408)
                throw new ProviderCallError(
                  `provider_http_${String(error.response.status)}`,
                  classifyProviderHttpStatus(error.response.status),
                );
            }
            throw error;
          }
        },
        () => ({ outcome: "accepted", externalId: null }),
      );
      if (outcome.outcome === "accepted")
        return { outcome: "accepted", value: { status: "disconnected" } };
      if (outcome.outcome === "rejected")
        return { ...outcome, retryAfterMs: null };
      return outcome;
    },
  };
}
