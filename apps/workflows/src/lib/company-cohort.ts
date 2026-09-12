import "server-only";

import type { CompanyCohortSearchPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createCrustCompanyCohortSearch } from "@provena/integrations/crust";

/**
 * Null refuses every company cohort route at admission without a provider
 * call. Only the exact gate plus the workflows-only Crust key selects Crust.
 */
export function createCompanyCohortSearchProvider(
  config: Pick<
    WorkflowsConfig,
    "a5CompanyCohortRouteEnabled" | "crustDataApiKey"
  >,
  dependencies: Readonly<{ fetchApi: typeof fetch }>,
): CompanyCohortSearchPort | null {
  return config.a5CompanyCohortRouteEnabled &&
    config.crustDataApiKey !== undefined
    ? createCrustCompanyCohortSearch({
        apiKey: config.crustDataApiKey,
        fetchApi: dependencies.fetchApi,
      })
    : null;
}
