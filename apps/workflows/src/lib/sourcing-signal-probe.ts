import "server-only";

import type { SourcingSignalProbePort } from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import { createCrustSignalProbe } from "@provena/integrations/crust";

/**
 * Null keeps the Run workflow from registering or admitting probe work at all.
 * Only the exact gate plus the workflows-only Crust key selects Crust.
 */
export function createSourcingSignalProbeProvider(
  config: Pick<WorkflowsConfig, "a5SignalProbeEnabled" | "crustDataApiKey">,
  dependencies: Readonly<{ fetchApi: typeof fetch }>,
): SourcingSignalProbePort | null {
  return config.a5SignalProbeEnabled && config.crustDataApiKey !== undefined
    ? createCrustSignalProbe({
        apiKey: config.crustDataApiKey,
        fetchApi: dependencies.fetchApi,
      })
    : null;
}
