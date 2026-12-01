import "server-only";

import type { RoleTalentSampleProviderPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustRoleTalentSample,
  unavailableRoleTalentSample,
} from "@provena/integrations/crust";

import { isTalentIntelligenceProviderAvailable } from "./talent-intelligence";

/**
 * PRO-760. The Crustdata search of a role study spends money unattended, so the real adapter is chosen only
 * with the exact-`1` `TALENT_INTELLIGENCE_ENABLED` gate and `CRUSTDATA_API_KEY`; neither alone selects it.
 * Otherwise every call is `not_sent` as `provider_not_configured`, and the function does not claim a study at
 * all.
 */
export function createRoleTalentSample(
  config: Pick<
    WorkflowsConfig,
    | "crustDataApiKey"
    | "exaApiKey"
    | "openAiApiKey"
    | "talentIntelligenceEnabled"
  >,
  dependencies: Readonly<{ fetchApi: typeof fetch }> = { fetchApi: fetch },
): RoleTalentSampleProviderPort {
  if (!isTalentIntelligenceProviderAvailable(config, "crustdata")) {
    return unavailableRoleTalentSample;
  }
  return createCrustRoleTalentSample({
    apiKey: config.crustDataApiKey ?? null,
    fetchApi: dependencies.fetchApi,
  });
}
