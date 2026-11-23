import "server-only";

import type { WorkflowsConfig } from "@provena/config/workflows";

/**
 * PRO-654. The daily market refresh spends money unattended, so it needs both the
 * exact-`1` `MARKET_REFRESH_ENABLED` gate and `EXA_API_KEY`. Neither alone selects
 * it: with the gate and no key, or the key and no gate, the daily function returns
 * `configuration_unavailable` before it calls the database and a queued job ends
 * the same way without a lookup.
 */
export function isMarketRefreshAvailable(
  config: Pick<WorkflowsConfig, "exaApiKey" | "marketRefreshEnabled">,
): boolean {
  return config.marketRefreshEnabled && config.exaApiKey !== undefined;
}
