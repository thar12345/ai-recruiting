import "server-only";

import type { MarketHeadcountHistoryPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustMarketHeadcountHistory,
  unavailableMarketHeadcountHistory,
} from "@provena/integrations/crust";

/**
 * PRO-653. The Crustdata calls of the market headcount backfill. Selected only by
 * the existing `CRUSTDATA_API_KEY`, with no separate execution flag, like every
 * other Crust composition in this app. Without the key every call fails closed as
 * `provider_not_configured`, so a request ends failed on its first company with
 * nothing reserved, instead of the function being left out of the registry.
 */
export function createMarketHeadcountHistory(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
  dependencies: Readonly<{ fetchApi: typeof fetch }> = { fetchApi: fetch },
): MarketHeadcountHistoryPort {
  if (config.crustDataApiKey === undefined) {
    return unavailableMarketHeadcountHistory;
  }
  return createCrustMarketHeadcountHistory({
    apiKey: config.crustDataApiKey,
    fetchApi: dependencies.fetchApi,
  });
}
