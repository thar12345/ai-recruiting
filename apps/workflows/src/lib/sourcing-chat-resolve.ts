import "server-only";

import {
  unavailableSourcingResolve,
  type SourcingResolveCallContext,
  type SourcingResolveCompaniesOutcome,
  type SourcingResolvePort,
  type SourcingSuggestValuesOutcome,
} from "@provena/application";
import type { SourcingResolveKind } from "@provena/contracts";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustCompanyIdentify,
  createCrustSearchAutocomplete,
  type CrustSearchAutocompleteField,
} from "@provena/integrations/crust";

/**
 * F8 (PRO-258). Anti-corruption adapter over the two Crust adapters
 * (`company-identify.ts`, `search-autocomplete.ts`), the one implementation
 * of `SourcingResolvePort`. Selected only when the existing
 * `CRUSTDATA_API_KEY` is configured, with no separate execution flag,
 * following `sourcing-run-search.ts`'s own precedent.
 *
 * `location` is the one kind this adapter fans out itself: the tool
 * executor asks for it once, and this is where that becomes three
 * autocomplete calls (city, region, country), each independently reported
 * under its own labelled field. Every other kind is exactly one call.
 */
export function createSourcingChatResolve(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
): SourcingResolvePort {
  if (config.crustDataApiKey === undefined) return unavailableSourcingResolve;

  const identify = createCrustCompanyIdentify({
    apiKey: config.crustDataApiKey,
    fetchApi: fetch,
  });
  const autocomplete = createCrustSearchAutocomplete({
    apiKey: config.crustDataApiKey,
    fetchApi: fetch,
  });

  return Object.freeze({
    async resolveCompanies(
      names: readonly string[],
      context: SourcingResolveCallContext,
    ): Promise<SourcingResolveCompaniesOutcome> {
      const outcome = await identify.identify(names, context);
      if (outcome.outcome !== "accepted") {
        return Object.freeze({ outcome: "unavailable" as const });
      }
      return Object.freeze({
        outcome: "answered" as const,
        results: outcome.value.map((entry) =>
          Object.freeze({
            droppedCount: entry.droppedCount,
            matches: entry.matches,
            query: entry.query,
          }),
        ),
      });
    },
    async suggestValues(
      kind: Exclude<SourcingResolveKind, "company">,
      query: string,
      context: SourcingResolveCallContext,
    ): Promise<SourcingSuggestValuesOutcome> {
      const fields: readonly CrustSearchAutocompleteField[] =
        kind === "location"
          ? Object.freeze(["person_city", "person_region", "person_country"])
          : Object.freeze([kind]);

      const results = await Promise.all(
        fields.map(async (field) => {
          const outcome = await autocomplete.suggest(field, query, context);
          return Object.freeze({
            field,
            suggestions: outcome.outcome === "accepted" ? outcome.value : [],
          });
        }),
      );
      return Object.freeze({
        outcome: "answered" as const,
        results,
      });
    },
  });
}
