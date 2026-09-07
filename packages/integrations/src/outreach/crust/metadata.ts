import type { ContactEnrichmentMetadata } from "@provena/application";

function nonnegativeHeader(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null || !/^\d+(?:\.\d+)?$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value <= Number.MAX_SAFE_INTEGER
    ? value
    : null;
}

export function readContactEnrichmentMetadata(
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
    // Crust documents a duration in seconds. Reject unreasonable values rather than
    // reinterpret an epoch or shorten a provider cooldown by clamping it.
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
