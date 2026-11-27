import "server-only";

import {
  matchCrustCompanyCandidate,
  unavailableCompanyGrowth,
  type CompanyGrowthIdentifyOutcome,
  type CompanyGrowthPort,
  type CompanyGrowthReadOutcome,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustCompanyIdentify,
  createCrustCompanySearchByIds,
} from "@provena/integrations/crust";

/**
 * The Crustdata calls of a company growth read: the free identify that names the
 * company, then the one paid search by id that reads its twelve-month headcount
 * growth. Selected only by the existing `CRUSTDATA_API_KEY`, with no separate
 * execution flag, like every other Crust composition in this app. Without the key
 * every call fails closed as `provider_not_configured` and nothing is sent.
 *
 * The search adapter says whether its answer was well-formed and successful. Only such an
 * answer without the company is a miss, which is kept for every Role; every other path is a
 * failed call, retried by a later cycle, whatever receipt it carried.
 */
export function createAutonomousSourcingCompanyGrowth(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
  dependencies: Readonly<{ fetchApi: typeof fetch }> = { fetchApi: fetch },
): CompanyGrowthPort {
  if (config.crustDataApiKey === undefined) return unavailableCompanyGrowth;
  const identifyPort = createCrustCompanyIdentify({
    apiKey: config.crustDataApiKey,
    fetchApi: dependencies.fetchApi,
  });
  const searchPort = createCrustCompanySearchByIds({
    apiKey: config.crustDataApiKey,
    fetchApi: dependencies.fetchApi,
  });

  const port: CompanyGrowthPort = {
    identify: async (
      request,
      context,
    ): Promise<CompanyGrowthIdentifyOutcome> => {
      const identified = await identifyPort.identify([request.name], context);
      if (identified.outcome !== "accepted") {
        return {
          dispatched: identified.dispatched,
          errorCode: identified.errorCode,
          outcome: "failed",
        };
      }
      const crustCompanyId = matchCrustCompanyCandidate(
        request,
        identified.value[0]?.matches ?? [],
      );
      return crustCompanyId === null
        ? { outcome: "no_match" }
        : { crustCompanyId, outcome: "matched" };
    },
    read: async (
      crustCompanyId,
      context,
    ): Promise<CompanyGrowthReadOutcome> => {
      const searched = await searchPort.searchByIds([crustCompanyId], context);
      // Only a well-formed successful answer can say the provider has nothing for the company.
      // Every other path, an error status, a body that is not JSON or is malformed, a timeout,
      // is a failed call that waits for a later cycle, charged what its receipt says.
      if (!searched.answered) {
        return {
          creditsUsedMilli: searched.creditsUsedMilli,
          errorCode: "provider_unavailable",
          outcome: "failed",
        };
      }
      const row = searched.results.find(
        (result) => result.providerCompanyId === crustCompanyId,
      );
      if (row === undefined) {
        return {
          creditsUsedMilli: searched.creditsUsedMilli,
          outcome: "not_returned",
        };
      }
      if (row.growthPctTwelveMonthToday === null) {
        return {
          creditsUsedMilli: searched.creditsUsedMilli,
          outcome: "not_returned",
        };
      }
      return {
        creditsUsedMilli: searched.creditsUsedMilli,
        growthBasisPoints: Math.round(row.growthPctTwelveMonthToday * 100),
        outcome: "found",
      };
    },
  };
  return Object.freeze(port);
}
