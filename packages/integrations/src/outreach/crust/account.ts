import "server-only";

import {
  unavailableContactEnrichmentDiscovery,
  type ContactEnrichmentAccountAccess,
  type ContactEnrichmentDiscoveryContext,
  type ContactEnrichmentDiscoveryEndpoint,
  type ContactEnrichmentDiscoveryErrorCode,
  type ContactEnrichmentDiscoveryOutcome,
  type ContactEnrichmentDiscoveryPort,
  type ContactEnrichmentDiscoveryReceipt,
} from "@provena/application";
import {
  crustAccountResponseByteLimit,
  crustAccountHttpFailure,
  parseCrustAccountPermissions,
  parseCrustAccountCredits,
} from "./account-contract.ts";
import {
  readContactEnrichmentMetadata,
  readEnforcedContactEnrichmentMetadata,
} from "./metadata.ts";
import { readJson, DeadlineError, MalformedBodyError } from "./http.ts";

export type CrustAccountDiscoveryOptions = Readonly<{
  apiKey: string | null;
  fetchApi: typeof fetch;
  now?: () => number;
  random?: () => number;
  wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
}>;

const urls = Object.freeze({
  permissions:
    "https://api.crustdata.com/account/endpoints?path=/person/contact/enrich",
  credits: "https://api.crustdata.com/account/credits",
});

function waitFor(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DeadlineError());
      return;
    }
    const timer = setTimeout(done, milliseconds);
    function done() {
      signal.removeEventListener("abort", aborted);
      resolve();
    }
    function aborted() {
      clearTimeout(timer);
      reject(new DeadlineError());
    }
    signal.addEventListener("abort", aborted, { once: true });
  });
}

/**
 * At most two free GETs under one ten-second deadline; construction is inert.
 * Public contract: docs.crustdata.com/general/{permissions,credits} (2026-09-06).
 * No contact request, retry, DB write, or schedule is reachable from this port.
 */
export function createCrustAccountDiscovery(
  options: CrustAccountDiscoveryOptions,
): ContactEnrichmentDiscoveryPort {
  if (!options.apiKey?.trim()) return unavailableContactEnrichmentDiscovery;
  const apiKey = options.apiKey;
  const now = options.now ?? Date.now;
  return Object.freeze({
    provider: "crust",
    discover: async (
      context: ContactEnrichmentDiscoveryContext,
    ): Promise<ContactEnrichmentDiscoveryOutcome> => {
      const receipts: ContactEnrichmentDiscoveryReceipt[] = [];
      let observedAccess: ContactEnrichmentAccountAccess | null = null;
      let creditsRemaining: number | null = null;
      const failed = (
        errorCode: ContactEnrichmentDiscoveryErrorCode,
      ): ContactEnrichmentDiscoveryOutcome =>
        Object.freeze({
          outcome: "failed",
          errorCode,
          observedAccess,
          creditsRemaining,
          receipts: Object.freeze([...receipts]),
        });
      const deadline =
        context.deadline instanceof Date ? context.deadline.getTime() : NaN;
      if (
        !Number.isFinite(deadline) ||
        (context.tokenLimitRpm !== null &&
          (!Number.isSafeInteger(context.tokenLimitRpm) ||
            context.tokenLimitRpm < 0))
      )
        return failed("provider_invalid_request");
      const startedAt = now();
      const expiresAt = Math.min(deadline, startedAt + 10_000);
      const timeoutMs = expiresAt - startedAt;
      if (timeoutMs <= 0) return failed("provider_timeout");
      const random = (options.random ?? Math.random)();
      const jitterMs =
        Number.isFinite(random) && random >= 0 && random < 1
          ? Math.floor(random * 251)
          : 0;
      const controller = new AbortController();
      const wait = options.wait ?? waitFor;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new DeadlineError());
        }, timeoutMs);
      });
      const read = async (endpoint: ContactEnrichmentDiscoveryEndpoint) => {
        if (controller.signal.aborted || now() >= expiresAt)
          throw new DeadlineError();
        const receiptIndex = receipts.length;
        receipts.push({
          endpoint,
          httpStatus: null,
          metadata: readContactEnrichmentMetadata(new Headers(), 0),
        });
        const response = await Promise.race([
          options
            .fetchApi(urls[endpoint], {
              method: "GET",
              redirect: "error",
              cache: "no-store",
              headers: {
                Authorization: `Bearer ${apiKey}`,
                "x-api-version": "2025-11-01",
                Accept: "application/json",
              },
              signal: controller.signal,
            })
            .then((value) => {
              if (controller.signal.aborted) {
                void value.body?.cancel().catch(() => undefined);
                throw new DeadlineError();
              }
              return value;
            }),
          timeout,
        ]);
        const metadata = readEnforcedContactEnrichmentMetadata(
          response.headers,
          response.status,
          jitterMs,
        );
        receipts[receiptIndex] = Object.freeze({
          endpoint,
          httpStatus: response.status,
          metadata,
        });
        if (metadata.creditsUsed !== null && metadata.creditsUsed > 0) {
          void response.body?.cancel().catch(() => undefined);
          return {
            ok: false as const,
            errorCode: "provider_discovery_billed" as const,
          };
        }
        let body: unknown;
        if (response.status === 403) {
          try {
            body = await Promise.race([
              readJson(
                response,
                controller.signal,
                crustAccountResponseByteLimit,
              ),
              timeout,
            ]);
          } catch {
            body = undefined;
          }
        } else if (response.ok) {
          body = await Promise.race([
            readJson(
              response,
              controller.signal,
              crustAccountResponseByteLimit,
            ),
            timeout,
          ]);
        } else {
          void response.body?.cancel().catch(() => undefined);
        }
        const errorCode = crustAccountHttpFailure(response.status, body);
        return errorCode
          ? { ok: false as const, errorCode }
          : { ok: true as const, body };
      };
      try {
        const permissionsDispatchedAt = now();
        const permissionsResponse = await read("permissions");
        const permissionsReceivedAt = now();
        if (!permissionsResponse.ok)
          return failed(permissionsResponse.errorCode);
        const permissions = parseCrustAccountPermissions(
          permissionsResponse.body,
        );
        if (!permissions.ok) return failed(permissions.errorCode);
        observedAccess = permissions.value;
        const observedTokenLimitRpm = permissions.value.tokenLimitRpm;
        const tokenLimitRpm =
          context.tokenLimitRpm === null
            ? observedTokenLimitRpm
            : observedTokenLimitRpm === null
              ? context.tokenLimitRpm
              : Math.min(context.tokenLimitRpm, observedTokenLimitRpm);
        if (tokenLimitRpm !== null) {
          if (tokenLimitRpm === 0) return failed("provider_rate_limited");
        }
        const retryAfterMs = receipts[0]?.metadata.retryAfterMs ?? 0;
        const nextDispatchAt = Math.max(
          permissionsReceivedAt + retryAfterMs,
          tokenLimitRpm === null
            ? permissionsReceivedAt
            : permissionsDispatchedAt + Math.ceil(60_000 / tokenLimitRpm),
        );
        if (nextDispatchAt >= expiresAt) return failed("provider_rate_limited");
        const waitMs = nextDispatchAt - now();
        if (waitMs > 0)
          await Promise.race([wait(waitMs, controller.signal), timeout]);
        if (controller.signal.aborted || now() < nextDispatchAt)
          return failed("provider_rate_limited");
        const creditsResponse = await read("credits");
        if (!creditsResponse.ok) return failed(creditsResponse.errorCode);
        const credits = parseCrustAccountCredits(creditsResponse.body);
        if (!credits.ok) return failed(credits.errorCode);
        creditsRemaining = credits.value;
        if (creditsRemaining === 0) return failed("provider_credits_exhausted");
        return Object.freeze({
          outcome: "available",
          value: Object.freeze({
            ...permissions.value,
            creditsRemaining: credits.value,
          }),
          receipts: Object.freeze([...receipts]),
        });
      } catch (error) {
        return failed(
          error instanceof MalformedBodyError
            ? "provider_response_malformed"
            : controller.signal.aborted || error instanceof DeadlineError
              ? "provider_timeout"
              : "provider_unavailable",
        );
      } finally {
        clearTimeout(timer);
        controller.abort();
      }
    },
  });
}
