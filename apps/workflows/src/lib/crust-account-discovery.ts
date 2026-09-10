import "server-only";

import {
  unavailableCrustCapabilityDiscovery,
  type CrustCapabilityDiscoveryPort,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustCapabilityDiscovery,
  type CrustCapabilityDiscoveryOptions,
} from "@provena/integrations/crust";

/** Construction is inert; all calls still require the shared protected probe lease. */
export function createWorkflowCrustCapabilityDiscovery(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
  options: Omit<CrustCapabilityDiscoveryOptions, "apiKey">,
): CrustCapabilityDiscoveryPort {
  if (config.crustDataApiKey === undefined)
    return unavailableCrustCapabilityDiscovery;
  return createCrustCapabilityDiscovery({
    ...options,
    apiKey: config.crustDataApiKey,
  });
}
