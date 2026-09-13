import type { ContactEnrichmentMetadata } from "@provena/application";

function nonnegativeHeader(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null || !/^\d+(?:\.\d+)?$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value <= Number.MAX_SAFE_INTEGER
    ? value
    : null;
}

/** Safe Crust receipt metadata; no response prose or unrestricted header crosses. */
export function readCrustMetadata(
  headers: Headers,
  jitterMs: number,
): ContactEnrichmentMetadata {
  const requestId = headers.get("x-request-id");
  const seconds = nonnegativeHeader(headers, "x-ratelimit-reset");
  const remaining = nonnegativeHeader(headers, "x-ratelimit-remaining");
  return {
    creditsUsed: nonnegativeHeader(headers, "x-credits-used"),
    requestId:
      requestId !== null && /^[A-Za-z0-9._:-]{1,200}$/.test(requestId)
        ? requestId
        : null,
    retryAfterMs:
      seconds !== null && seconds <= 86_400
        ? Math.ceil(seconds * 1000) +
          (Number.isInteger(jitterMs) && jitterMs >= 0 && jitterMs <= 250
            ? jitterMs
            : 0)
        : null,
    rateRemaining:
      remaining !== null && Number.isInteger(remaining) ? remaining : null,
  };
}

export { readCrustMetadata as readContactEnrichmentMetadata };

/**
 * Crust sends `x-ratelimit-reset` on every answer while requests remain in the
 * window, and answers calls made inside that reset (PRO-184 and PRO-187
 * canaries: Search 29 of 30 and autocomplete 299 of 300, each with a
 * 60-second reset). Settlement holds the shared token and endpoint gates for
 * any reported cooldown, so the reset is one only when the remaining count
 * shows the window spent, the count is missing or malformed, or the provider
 * refused the call with 429.
 */
export function crustEnforcedCooldownMs(
  observed: Readonly<{
    rateRemaining: number | null;
    retryAfterMs: number | null;
  }>,
  httpStatus: number,
): number | null {
  return httpStatus === 429 ||
    observed.rateRemaining === null ||
    observed.rateRemaining === 0
    ? observed.retryAfterMs
    : null;
}

export type CrustReceiptMetadata = Readonly<{
  creditsUsedMilli: number | null;
  privateRequestId: string | null;
  rateRemaining: number | null;
  retryAfterMs: number | null;
}>;

/**
 * Receipt metadata for one sourcing Crust response: exact milli-credits, the
 * private request ID and only the cooldown the shared gates must enforce.
 */
export function readCrustReceiptMetadata(
  headers: Headers,
  httpStatus: number,
  jitterMs: number,
): CrustReceiptMetadata {
  const value = readCrustMetadata(headers, jitterMs);
  const rawCredits = headers.get("x-credits-used");
  let creditsUsedMilli: number | null = null;
  if (rawCredits !== null && /^\d+(?:\.\d{1,3})?$/u.test(rawCredits)) {
    const [whole = "0", fraction = ""] = rawCredits.split(".");
    const parsed = Number(`${whole}${fraction.padEnd(3, "0")}`);
    if (Number.isSafeInteger(parsed)) creditsUsedMilli = parsed;
  }
  return Object.freeze({
    creditsUsedMilli,
    privateRequestId: value.requestId,
    rateRemaining: value.rateRemaining,
    retryAfterMs: crustEnforcedCooldownMs(value, httpStatus),
  });
}
