import "server-only";

import {
  unavailableSourcingPeoplePreview,
  type SourcingPeoplePreviewCallContext,
  type SourcingPeoplePreviewOutcome,
  type SourcingPeoplePreviewPort,
  type SourcingPeoplePreviewRequest,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustProfessionalSearch,
  crustProfessionalSearchProjectionV1,
  type CrustAnySearchRequest,
} from "@provena/integrations/crust";

/**
 * F9 (PRO-259). Adapts the real Crust `/person/search` port to
 * `SourcingPeoplePreviewPort`, following `sourcing-run-search.ts`'s own
 * precedent exactly: the application layer's request carries only the
 * compiled filter tree, sort tuple and sample size, so this is the one place
 * the fixed V1 field projection joins them into the actual wire request.
 * Selected only by the existing `CRUSTDATA_API_KEY` -- no separate execution
 * flag, the same rule every other Crust adapter in this boundary follows.
 */
export function createSourcingChatPreview(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
): SourcingPeoplePreviewPort {
  if (config.crustDataApiKey === undefined) {
    return unavailableSourcingPeoplePreview;
  }

  const port = createCrustProfessionalSearch({
    apiKey: config.crustDataApiKey,
    fetchApi: fetch,
  });

  return Object.freeze({
    provider: "crust" as const,
    previewPeople: async (
      request: SourcingPeoplePreviewRequest,
      context: SourcingPeoplePreviewCallContext,
    ): Promise<SourcingPeoplePreviewOutcome> => {
      // The compiler only ever produces the closed field/sort vocabulary the
      // wire schema accepts; the port itself re-validates every field with
      // `parseCrustProfessionalSearchRequest` before dispatch.
      const wireRequest = {
        fields: [...crustProfessionalSearchProjectionV1],
        filters: request.compiled.filters,
        limit: request.limit,
        sorts: request.compiled.sorts,
      } as unknown as CrustAnySearchRequest;
      const outcome = await port.search(wireRequest, context);
      const creditsUsedMilli = outcome.metadata.creditsUsedMilli;

      if (outcome.outcome === "accepted") {
        return Object.freeze({
          creditsUsedMilli,
          dispatched: true as const,
          outcome: "accepted" as const,
          profiles: outcome.value.profiles,
          remarks: outcome.value.remarks,
          totalCount: outcome.value.totalCount,
          totalCountRelation: outcome.value.totalCountRelation,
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
