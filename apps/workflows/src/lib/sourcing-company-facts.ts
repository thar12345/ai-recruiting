import "server-only";

import { randomUUID } from "node:crypto";

import type {
  CompanyFactsProviderPort,
  CompanyHistoryWrite,
  CompanySnapshotWrite,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustCompanyEnrich,
  createCrustCompanySearchByIds,
} from "@provena/integrations/crust";
import type { ProfessionalSearchCallContext } from "@provena/integrations/crust";

/** Mirrors `sourcing-run-search.ts`'s own per-call budget: comfortably inside
 * `ensureCompanyFacts`'s 120 s phase deadline, which admits (and can wait
 * out) several batches of this size. */
const providerCallTimeoutMilliseconds = 30_000;

export const unavailableSourcingCompanyFacts: CompanyFactsProviderPort =
  Object.freeze({
    enrich: async () => Object.freeze({ creditsUsedMilli: null, results: [] }),
    name: "crust" as const,
    searchByIds: async () =>
      Object.freeze({ creditsUsedMilli: null, results: [] }),
  });

/** Crust company ids are positive integers; the application carries every
 * provider's id as text. An id that is not one is not a Crust company. */
function crustIds(companyIds: readonly string[]): readonly number[] {
  return companyIds.flatMap((id) => {
    const parsed = Number(id);
    return Number.isSafeInteger(parsed) && parsed > 0 ? [parsed] : [];
  });
}

/**
 * Adapts the two real Crust adapters (`company-search-by-ids.ts`,
 * `company-enrich.ts`) to the application `CompanyFactsProviderPort`
 * `ensureCompanyFacts` calls: their observation shapes already match the
 * port's own `CompanySnapshotWrite`/`CompanyHistoryWrite` field-for-field
 * (see each adapter's own doc comment), so this composition only supplies
 * the per-call `ProfessionalSearchCallContext` and unwraps the result.
 * Selected only by the existing `CRUSTDATA_API_KEY`, with no separate
 * execution flag -- the same rule `sourcing-run-search.ts`,
 * `sourcing-chat-resolve.ts` and every other Crust composition in this app
 * follow.
 */
export function createSourcingCompanyFacts(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
): CompanyFactsProviderPort {
  if (config.crustDataApiKey === undefined) {
    return unavailableSourcingCompanyFacts;
  }

  const searchByIdsPort = createCrustCompanySearchByIds({
    apiKey: config.crustDataApiKey,
    fetchApi: fetch,
  });
  const enrichPort = createCrustCompanyEnrich({
    apiKey: config.crustDataApiKey,
    fetchApi: fetch,
  });

  const callContext = (): ProfessionalSearchCallContext =>
    Object.freeze({
      correlationId: randomUUID(),
      deadline: new Date(Date.now() + providerCallTimeoutMilliseconds),
    });

  return Object.freeze({
    enrich: async (companyIds) => {
      const result = await enrichPort.enrich(
        crustIds(companyIds),
        callContext(),
      );
      return Object.freeze({
        creditsUsedMilli: result.creditsUsedMilli,
        results: result.results.map((history): CompanyHistoryWrite => ({
          ...history,
          providerCompanyId: String(history.providerCompanyId),
        })),
      });
    },
    name: "crust" as const,
    searchByIds: async (companyIds) => {
      const result = await searchByIdsPort.searchByIds(
        crustIds(companyIds),
        callContext(),
      );
      return Object.freeze({
        creditsUsedMilli: result.creditsUsedMilli,
        results: result.results.map((snapshot): CompanySnapshotWrite => ({
          ...snapshot,
          provider: "crust",
          providerCompanyId: String(snapshot.providerCompanyId),
        })),
      });
    },
  });
}
