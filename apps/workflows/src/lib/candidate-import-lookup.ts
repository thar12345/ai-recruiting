import "server-only";

import {
  unavailableCandidateImportLookup,
  type CandidateImportLookupPort,
} from "@provena/application";

import type { WorkflowsConfig } from "@provena/config/workflows";
import { createCrustCandidateImportLookup } from "@provena/integrations/crust";

/** The physical Search gate covers bounded name lookup; URL lookup remains blocked. */
export function createCandidateImportLookupProvider(
  config: Pick<WorkflowsConfig, "a5SourcingSearchEnabled" | "crustDataApiKey">,
  dependencies: Readonly<{ fetchApi: typeof fetch }>,
): CandidateImportLookupPort {
  return config.a5SourcingSearchEnabled && config.crustDataApiKey !== undefined
    ? createCrustCandidateImportLookup({
        apiKey: config.crustDataApiKey,
        fetchApi: dependencies.fetchApi,
      })
    : unavailableCandidateImportLookup;
}
