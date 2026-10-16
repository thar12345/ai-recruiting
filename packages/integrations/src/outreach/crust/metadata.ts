import type { ContactEnrichmentMetadata } from "@provena/application";
import {
  crustEnforcedCooldownMs,
  readContactEnrichmentMetadata,
} from "../../crust/metadata.ts";

export { readContactEnrichmentMetadata };

/**
 * Contact enrichment receipt metadata carrying only the cooldown the shared
 * Crust gates must enforce; the raw reset Crust sends on every answer while
 * requests remain would otherwise hold the token gate for a full window.
 */
export function readEnforcedContactEnrichmentMetadata(
  headers: Headers,
  httpStatus: number,
  jitterMs: number,
): ContactEnrichmentMetadata {
  const observed = readContactEnrichmentMetadata(headers, jitterMs);
  return {
    ...observed,
    retryAfterMs: crustEnforcedCooldownMs(observed, httpStatus),
  };
}
