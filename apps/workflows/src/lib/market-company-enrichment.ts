import "server-only";

import type { MarketCompanyEnrichmentProviderPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustMarketCompanyEnrichment,
  unavailableMarketCompanyEnrichment,
} from "@provena/integrations/crust";

import { isTalentIntelligenceProviderAvailable } from "./talent-intelligence";

/**
 * PRO-754. The Crustdata calls of the monthly company enrichment spend money unattended, so the real
 * adapter is chosen only with the exact-`1` `TALENT_INTELLIGENCE_ENABLED` gate and `CRUSTDATA_API_KEY`;
 * neither alone selects it. Otherwise every call fails closed as `provider_not_configured`, and the daily
 * function does not claim a company at all.
 */
export function createMarketCompanyEnrichment(
  config: Pick<
    WorkflowsConfig,
    | "crustDataApiKey"
    | "exaApiKey"
    | "openAiApiKey"
    | "talentIntelligenceEnabled"
  >,
  dependencies: Readonly<{ fetchApi: typeof fetch }> = { fetchApi: fetch },
): MarketCompanyEnrichmentProviderPort {
  if (!isTalentIntelligenceProviderAvailable(config, "crustdata")) {
    return unavailableMarketCompanyEnrichment;
  }
  return createCrustMarketCompanyEnrichment({
    apiKey: config.crustDataApiKey ?? null,
    fetchApi: dependencies.fetchApi,
  });
}
