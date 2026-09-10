import "server-only";

import {
  unavailableContactEnrichment,
  type ContactEnrichmentPort,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustContactEnrichment,
  type CrustContactEnrichmentOptions,
} from "@provena/integrations/outreach/crust";

/** Configuration selects a port only; every actual call still requires M4 admission. */
export function createEnrichmentMemberProvider(
  config: Pick<WorkflowsConfig, "contactEnrichmentEnabled" | "crustDataApiKey">,
  options: Omit<CrustContactEnrichmentOptions, "apiKey">,
): ContactEnrichmentPort {
  if (!config.contactEnrichmentEnabled || config.crustDataApiKey === undefined)
    return unavailableContactEnrichment;
  return createCrustContactEnrichment({
    ...options,
    apiKey: config.crustDataApiKey,
  });
}
