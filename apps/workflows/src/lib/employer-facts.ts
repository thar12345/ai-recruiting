import "server-only";

import type { EmployerFactsPort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createCrustEmployerFacts } from "@provena/integrations/crust";

/**
 * Null keeps the Run workflow from registering or admitting employer-facts work
 * at all. Only the exact gate plus the workflows-only Crust key selects Crust.
 */
export function createEmployerFactsProvider(
  config: Pick<WorkflowsConfig, "a5EmployerFactsEnabled" | "crustDataApiKey">,
  dependencies: Readonly<{ fetchApi: typeof fetch }>,
): EmployerFactsPort | null {
  return config.a5EmployerFactsEnabled && config.crustDataApiKey !== undefined
    ? createCrustEmployerFacts({
        apiKey: config.crustDataApiKey,
        fetchApi: dependencies.fetchApi,
      })
    : null;
}
