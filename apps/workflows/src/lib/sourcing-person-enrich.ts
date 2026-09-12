import "server-only";

import type { SourcingPersonEnrichPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createCrustPersonEnrich } from "@provena/integrations/crust";

/**
 * Null keeps the enrichment worker from registering or admitting any Stage-2
 * work. Only the exact gate plus the workflows-only Crust key selects Crust.
 */
export function createSourcingPersonEnrichProvider(
  config: Pick<WorkflowsConfig, "a5PersonEnrichEnabled" | "crustDataApiKey">,
  dependencies: Readonly<{ fetchApi: typeof fetch }>,
): SourcingPersonEnrichPort | null {
  return config.a5PersonEnrichEnabled && config.crustDataApiKey !== undefined
    ? createCrustPersonEnrich({
        apiKey: config.crustDataApiKey,
        fetchApi: dependencies.fetchApi,
      })
    : null;
}
