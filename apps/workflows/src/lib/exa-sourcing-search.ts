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
  type ExaCompanySearchIssueReport,
} from "@provena/integrations/exa";

import { workflowsLogger } from "../observability";

/**
 * A 200 answer the company contract could not fully read: which schema paths
 * failed and how, so a provider shape change can be found without the body,
 * which holds provider data and is never logged.
 */
export function logExaCompanySearchIssues(
  report: ExaCompanySearchIssueReport,
): void {
  workflowsLogger.warn(
    {
      correlation_id: report.correlationId,
      dropped_count: report.droppedCount,
      error_code: report.errorCode,
      issues: report.issues,
    },
    "exa_company_search_response_issues",
  );
}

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
    companyLookup: createExaCompanySearch(config.exaApiKey, {
      onResponseIssues: logExaCompanySearchIssues,
    }),
    peopleSearch: createExaPeopleSearch(config.exaApiKey),
  });
}
