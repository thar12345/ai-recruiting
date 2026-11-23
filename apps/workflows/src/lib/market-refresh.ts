import "server-only";

import type { WorkflowsConfig } from "@provena/config/workflows";

/**
 * PRO-654. The daily market refresh spends money unattended, so it needs both the
 * exact-`1` `MARKET_REFRESH_ENABLED` gate and `EXA_API_KEY`. Neither alone selects
 * it: with the gate and no key, or the key and no gate, the daily function answers
 * `configuration_unavailable` for its queue without calling the queue door (so no
 * dormancy pass runs and nothing is queued) and a queued job ends the same way without a
 * lookup. The daily evaluation of the market signals runs either way: it calls no provider.
 */
export function isMarketRefreshAvailable(
  config: Pick<WorkflowsConfig, "exaApiKey" | "marketRefreshEnabled">,
): boolean {
  return config.marketRefreshEnabled && config.exaApiKey !== undefined;
}

/**
 * PRO-656. The daily market news research spends money unattended, so it needs the same
 * exact-`1` `MARKET_REFRESH_ENABLED` gate and `OPENAI_API_KEY`. With the gate off the whole market
 * refresh stops, news included: the daily function answers `configuration_unavailable` without
 * calling its door, so no subject is chosen, no task is queued and nothing is spent, and a task
 * already queued ends `configuration_unavailable` without a call. Without the key but with the
 * gate the same holds. `EXA_API_KEY` is not part of it: a strong event for an untracked company
 * then ends unconfirmed, because no lookup can confirm it.
 */
export function isMarketNewsAvailable(
  config: Pick<WorkflowsConfig, "marketRefreshEnabled" | "openAiApiKey">,
): boolean {
  return config.marketRefreshEnabled && config.openAiApiKey !== undefined;
}
