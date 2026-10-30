import "server-only";

import type {
  ExaSourcingRunSearchPort,
  SourcingCompanyLookupPort,
} from "@provena/application";
import {
  unavailableExaSourcingRunSearch,
  unavailableSourcingCompanyLookup,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createExaCompanySearch,
  createExaPeopleSearch,
} from "@provena/integrations/exa";

/**
 * The Exa people search and company lookup ports. `EXA_API_KEY` alone selects
 * the real adapters, with no separate gate, as for the Crust search port;
 * without it both answer `provider_not_configured` and no provider is built.
 */
export function createExaSourcingPorts(
  config: Pick<WorkflowsConfig, "exaApiKey">,
): Readonly<{
  companyLookup: SourcingCompanyLookupPort;
  peopleSearch: ExaSourcingRunSearchPort;
}> {
  if (config.exaApiKey === undefined) {
    return Object.freeze({
      companyLookup: unavailableSourcingCompanyLookup,
      peopleSearch: unavailableExaSourcingRunSearch,
    });
  }
  return Object.freeze({
    companyLookup: createExaCompanySearch(config.exaApiKey),
    peopleSearch: createExaPeopleSearch(config.exaApiKey),
  });
}
