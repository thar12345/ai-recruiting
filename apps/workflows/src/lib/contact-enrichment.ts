import "server-only";

import {
  unavailableContactEnrichmentDiscovery,
  type ContactEnrichmentDiscoveryPort,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustAccountDiscovery,
  type CrustAccountDiscoveryOptions,
} from "@provena/integrations/outreach/crust";

/** Construction is inert; both callers require the shared protected M5 probe lease. */
export function createContactEnrichmentDiscovery(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
  options: Omit<CrustAccountDiscoveryOptions, "apiKey">,
): ContactEnrichmentDiscoveryPort {
  if (config.crustDataApiKey === undefined)
    return unavailableContactEnrichmentDiscovery;
  return createCrustAccountDiscovery({
    ...options,
    apiKey: config.crustDataApiKey,
  });
}
