import "server-only";

import {
  unavailableProfessionalSearch,
  type ProfessionalSearchPort,
} from "@provena/application";

import type { WorkflowsConfig } from "@provena/config/workflows";
import { createCrustProfessionalSearch } from "@provena/integrations/crust";

/** Select only the bounded production adapter behind the default-off gate. */
export function createSourcingProfessionalSearchProvider(
  config: Pick<WorkflowsConfig, "a5SourcingSearchEnabled" | "crustDataApiKey">,
  dependencies: Readonly<{ fetchApi: typeof fetch }>,
): ProfessionalSearchPort {
  return config.a5SourcingSearchEnabled && config.crustDataApiKey !== undefined
    ? createCrustProfessionalSearch({
        apiKey: config.crustDataApiKey,
        fetchApi: dependencies.fetchApi,
      })
    : unavailableProfessionalSearch;
}
