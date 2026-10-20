import "server-only";

import {
  unavailableLinkedInProfileEnrich,
  type LinkedInProfileEnrichCallContext,
  type LinkedInProfileEnrichOutcome,
  type LinkedInProfileEnrichPort,
  type LinkedInProfileEnrichRequest,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createCrustPersonEnrich } from "@provena/integrations/crust";

/**
 * Adapts the real Crust Person Enrich port to `LinkedInProfileEnrichPort`.
 * The application layer sees only the closed outcome and the cost; the
 * receipt's checksum, byte count and request id stay in the adapter. No gate
 * beyond the key itself, as for the search port.
 */
export function createLinkedInProfileEnrich(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
): LinkedInProfileEnrichPort {
  if (config.crustDataApiKey === undefined) {
    return unavailableLinkedInProfileEnrich;
  }
  const port = createCrustPersonEnrich({
    apiKey: config.crustDataApiKey,
    fetchApi: fetch,
  });
  return Object.freeze({
    provider: "crust" as const,
    enrich: async (
      request: LinkedInProfileEnrichRequest,
      context: LinkedInProfileEnrichCallContext,
    ): Promise<LinkedInProfileEnrichOutcome> => {
      const outcome = await port.enrich(request, context);
      const metadata = Object.freeze({
        creditsUsedMilli: outcome.metadata.creditsUsedMilli,
      });
      if (outcome.outcome === "accepted") {
        return Object.freeze({
          dispatched: true as const,
          metadata,
          outcome: "accepted" as const,
          value:
            outcome.value.matchStatus === "matched"
              ? Object.freeze({
                  matchStatus: "matched" as const,
                  personData: outcome.value.personData,
                })
              : Object.freeze({
                  matchStatus: outcome.value.matchStatus,
                  personData: null,
                }),
        });
      }
      if (outcome.outcome === "ambiguous") {
        return Object.freeze({
          dispatched: true as const,
          errorCode: outcome.errorCode,
          metadata,
          outcome: "ambiguous" as const,
        });
      }
      return Object.freeze({
        dispatched: outcome.dispatched,
        errorCode: outcome.errorCode,
        metadata,
        outcome: "failed" as const,
      });
    },
  });
}
