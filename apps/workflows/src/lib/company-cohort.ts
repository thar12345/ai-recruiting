import "server-only";

import type {
  CompanyCohortSearchPort,
  StrategyPoolProbePort,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustCompanyCohortSearch,
  createCrustStrategyPoolProbe,
} from "@provena/integrations/crust";

type CompanyCohortConfig = Pick<
  WorkflowsConfig,
  "a5CompanyCohortRouteEnabled" | "crustDataApiKey"
>;

/**
 * Null refuses every company cohort route at admission without a provider
 * call. Only the exact gate plus the workflows-only Crust key selects Crust.
 */
export function createCompanyCohortSearchProvider(
  config: CompanyCohortConfig,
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

/**
 * The `limit: 1` count of a resolved cohort's narrowed person request is part
 * of the company cohort capability: the same exact gate and key select it.
 */
export function createCompanyCohortPersonPoolProbeProvider(
  config: CompanyCohortConfig,
  dependencies: Readonly<{ fetchApi: typeof fetch }>,
): StrategyPoolProbePort | null {
  return config.a5CompanyCohortRouteEnabled &&
    config.crustDataApiKey !== undefined
    ? createCrustStrategyPoolProbe({
        apiKey: config.crustDataApiKey,
        fetchApi: dependencies.fetchApi,
      })
    : null;
}
