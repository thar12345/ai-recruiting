import "server-only";

import {
  unavailableProfessionalSearch,
  type ProfessionalSearchPort,
} from "@provena/application";

import type { WorkflowsConfig } from "@provena/config/workflows";
import { createCrustProfessionalSearch } from "@provena/integrations/crust";

/**
 * Select only the bounded production adapter behind the default-off gate. A
 * ranked route's hybrid request needs its own exact-`1` gate as well; without
 * it the adapter refuses that request before dispatch.
 */
export function createSourcingProfessionalSearchProvider(
  config: Pick<
    WorkflowsConfig,
    "a5RankedRouteEnabled" | "a5SourcingSearchEnabled" | "crustDataApiKey"
  >,
  dependencies: Readonly<{ fetchApi: typeof fetch }>,
): ProfessionalSearchPort {
  return config.a5SourcingSearchEnabled && config.crustDataApiKey !== undefined
    ? createCrustProfessionalSearch({
        apiKey: config.crustDataApiKey,
        fetchApi: dependencies.fetchApi,
        rankedRoutesEnabled: config.a5RankedRouteEnabled,
      })
    : unavailableProfessionalSearch;
}
