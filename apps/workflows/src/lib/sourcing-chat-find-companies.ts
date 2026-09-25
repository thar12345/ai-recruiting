import "server-only";

import {
  unavailableSourcingFindCompanies,
  type SourcingFindCompaniesCallContext,
  type SourcingFindCompaniesCompany,
  type SourcingFindCompaniesOutcome,
  type SourcingFindCompaniesPort,
  type SourcingFindCompaniesRequest,
} from "@provena/application";
import { isCanonicalWireLiteral } from "@provena/contracts";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustCompanyCohortSearch,
  type CrustCompanyCohortObservation,
  type CrustCompanyCohortSearchRequest,
} from "@provena/integrations/crust";

/**
 * F11 (PRO-261). Adapts the real Crust Company Search port
 * (`createCrustCompanyCohortSearch`, already checked and tested from the
 * deleted A5 Strategy lane) to `SourcingFindCompaniesPort`, following
 * `sourcing-chat-preview.ts`'s own precedent exactly: the application
 * layer's request carries only the compiled filter tree, sort tuple and row
 * limit, so this is the one place the fixed seven-field projection joins
 * them into the actual wire request. Selected only by the existing
 * `CRUSTDATA_API_KEY` -- no separate execution flag, the same rule every
 * other Crust adapter in this boundary follows.
 */

const findCompaniesFields = Object.freeze([
  "crustdata_company_id",
  "basic_info.name",
  "headcount.total",
  "headcount.growth_percent",
  "funding.last_round_type",
  "funding.last_fundraise_date",
  "revenue.acquisition_status",
] as const);

function basisPointsToPercent(basisPoints: number | null): number | null {
  return basisPoints === null ? null : basisPoints / 100;
}

/** Drops a row with no name -- the model-facing `companyId`/`name` pair is
 * what grounds a spec's `companyIds`, and a nameless row cannot be shown to
 * the Member as a removable chip -- uncounted, a provider data gap rather
 * than a row this tool boundary is turning away. A named row whose canonical
 * name fails the filter-value literal rule is dropped too, but counted
 * (PRO-299): a `past_company`/`current_company` exclude filter compiles to
 * `company_name not_in` on the exact grounded string, so this name is never
 * rewritten to fit -- see
 * `packages/application/src/sourcing-chat-tools.ts`'s
 * `withoutUngroundableNames` for the shared rationale. The caller
 * distinguishes the two only to decide what counts toward `droppedCount`. */
function toModelCompany(
  observation: CrustCompanyCohortObservation,
): SourcingFindCompaniesCompany | null {
  if (observation.companyName === null) return null;
  if (!isCanonicalWireLiteral(observation.companyName)) return null;
  return Object.freeze({
    acquisitionStatus: observation.acquisitionStatus,
    companyId: observation.providerCompanyId,
    growth12mPercent: basisPointsToPercent(observation.headcountGrowth12mBp),
    growth3mPercent: basisPointsToPercent(observation.headcountGrowth3mBp),
    growth6mPercent: basisPointsToPercent(observation.headcountGrowth6mBp),
    headcount: observation.headcountTotal,
    lastFundingRoundType: observation.lastFundingRoundType,
    lastFundraiseOn: observation.lastFundraiseOn,
    name: observation.companyName,
  });
}

export function createSourcingChatFindCompanies(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
  // Defaulted so the sole caller (`apps/workflows/src/app/api/inngest/route.ts`)
  // is unchanged, and a test can stub `fetchApi` -- precedent:
  // `crust-account-discovery.ts`.
  dependencies: Readonly<{ fetchApi: typeof fetch }> = Object.freeze({
    fetchApi: fetch,
  }),
): SourcingFindCompaniesPort {
  if (config.crustDataApiKey === undefined) {
    return unavailableSourcingFindCompanies;
  }

  const port = createCrustCompanyCohortSearch({
    apiKey: config.crustDataApiKey,
    fetchApi: dependencies.fetchApi,
  });

  return Object.freeze({
    provider: "crust" as const,
    findCompanies: async (
      request: SourcingFindCompaniesRequest,
      context: SourcingFindCompaniesCallContext,
    ): Promise<SourcingFindCompaniesOutcome> => {
      // The compiler only ever produces the closed field/sort vocabulary the
      // wire schema accepts; the port itself re-validates every field with
      // `crustCompanyCohortSearchRequestSchema` before dispatch.
      const wireRequest = {
        fields: [...findCompaniesFields],
        filters: request.compiled.filters,
        limit: request.limit,
        sorts: request.compiled.sorts.map((entry) => ({ ...entry })),
      } as unknown as CrustCompanyCohortSearchRequest;
      const outcome = await port.searchCompanyCohort(wireRequest, context);
      const creditsUsedMilli = outcome.metadata.creditsUsedMilli;

      if (outcome.outcome === "accepted") {
        const companies: SourcingFindCompaniesCompany[] = [];
        let droppedCount = 0;
        for (const observation of outcome.value.observations) {
          const company = toModelCompany(observation);
          if (company !== null) {
            companies.push(company);
          } else if (observation.companyName !== null) {
            // A nameless row is a provider data gap and stays uncounted; a
            // named row dropped only for failing the filter-value literal
            // rule counts toward `droppedCount` (PRO-299).
            droppedCount += 1;
          }
        }
        return Object.freeze({
          companies: Object.freeze(companies),
          creditsUsedMilli,
          dispatched: true as const,
          droppedCount,
          outcome: "accepted" as const,
          totalCount: outcome.value.totalCount,
        });
      }
      if (outcome.outcome === "ambiguous") {
        return Object.freeze({
          creditsUsedMilli,
          dispatched: true as const,
          outcome: "ambiguous" as const,
        });
      }
      return Object.freeze({
        creditsUsedMilli,
        dispatched: outcome.dispatched,
        errorCode: outcome.errorCode,
        outcome: "failed" as const,
      });
    },
  });
}
