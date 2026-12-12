import "server-only";

import type { PersonProfileRefreshProviderPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustPersonProfileRefresh,
  unavailableCrustPersonProfileRefresh,
} from "@provena/integrations/crust";

import { isTalentIntelligenceProviderAvailable } from "./talent-intelligence";

/**
 * PRO-765. The Crustdata person lookups of the profile refresh spend money unattended, so the real adapter
 * is chosen only with the exact-`1` `TALENT_INTELLIGENCE_ENABLED` gate and `CRUSTDATA_API_KEY`; neither
 * alone selects it. Otherwise every call is refused as `provider_not_configured`, and the hourly function
 * does not claim a request at all.
 */
export function createPersonProfileRefreshProvider(
  config: Pick<
    WorkflowsConfig,
    | "crustDataApiKey"
    | "exaApiKey"
    | "openAiApiKey"
    | "talentIntelligenceEnabled"
  >,
  dependencies: Readonly<{ fetchApi: typeof fetch }> = { fetchApi: fetch },
): PersonProfileRefreshProviderPort {
  if (!isTalentIntelligenceProviderAvailable(config, "crustdata")) {
    return unavailableCrustPersonProfileRefresh;
  }
  return createCrustPersonProfileRefresh({
    apiKey: config.crustDataApiKey ?? null,
    fetchApi: dependencies.fetchApi,
  });
}
