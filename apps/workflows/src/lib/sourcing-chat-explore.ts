import "server-only";

import {
  unavailableSourcingExploreValues,
  type SourcingExploreValuesCallContext,
  type SourcingExploreValuesOutcome,
  type SourcingExploreValuesPort,
  type SourcingExploreValuesRequest,
} from "@provena/application";
import { sourcingFieldCatalogRow } from "@provena/contracts";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createCrustSearchAutocomplete } from "@provena/integrations/crust";

/**
 * F10 (PRO-260). Anti-corruption adapter over the Crust `explore` autocomplete
 * call, the one implementation of `SourcingExploreValuesPort`. Selected only
 * when the existing `CRUSTDATA_API_KEY` is configured, with no separate
 * execution flag, following `sourcing-chat-resolve.ts` and
 * `sourcing-chat-preview.ts`'s own precedent exactly.
 *
 * The field catalog's own `providerPath` is the wire mapping: every
 * `SourcingExplorableFieldKey` names a catalog row whose `providerPath` is a
 * plain string (never `current_company`/`past_company`'s `{include,
 * exclude}` shape -- neither is explorable), so no separate field map is
 * kept here the way `sourcing-chat-resolve.ts` keeps one for `resolve`'s
 * seven kinds.
 */
export function createSourcingChatExplore(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
): SourcingExploreValuesPort {
  if (config.crustDataApiKey === undefined) {
    return unavailableSourcingExploreValues;
  }

  const autocomplete = createCrustSearchAutocomplete({
    apiKey: config.crustDataApiKey,
    fetchApi: fetch,
  });

  return Object.freeze({
    async exploreValues(
      request: SourcingExploreValuesRequest,
      context: SourcingExploreValuesCallContext,
    ): Promise<SourcingExploreValuesOutcome> {
      const providerPath = sourcingFieldCatalogRow(request.field).providerPath;
      if (typeof providerPath !== "string") {
        // Unreachable given `sourcingExplorableFieldKeys`'s own catalog test,
        // but this port never trusts that invariant blindly at the wire seam.
        return Object.freeze({ outcome: "unavailable" as const });
      }

      const outcome = await autocomplete.explore(
        { fieldPath: providerPath, query: request.query ?? "" },
        context,
      );

      if (outcome.outcome === "accepted") {
        return Object.freeze({
          outcome: "answered" as const,
          values: outcome.value,
        });
      }
      if (
        outcome.outcome === "failed" &&
        outcome.errorCode === "provider_invalid_request"
      ) {
        return Object.freeze({ outcome: "rejected" as const });
      }
      return Object.freeze({ outcome: "unavailable" as const });
    },
  });
}
