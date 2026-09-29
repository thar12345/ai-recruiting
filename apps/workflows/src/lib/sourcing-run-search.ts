import "server-only";

import {
  unavailableSourcingRunSearch,
  type SourcingRunSearchCallContext,
  type SourcingRunSearchOutcome,
  type SourcingRunSearchPort,
  type SourcingRunSearchRequest,
} from "@provena/application";
import type { WorkflowsConfig } from "@provena/config/workflows";
import {
  createCrustProfessionalSearch,
  crustProfessionalSearchProjectionV1,
  type CrustAnySearchRequest,
} from "@provena/integrations/crust";

/**
 * Adapts the real Crust `/person/search` port to `SourcingRunSearchPort`:
 * the application layer's request carries only the compiled filter tree,
 * sort tuple and batch size, so this is the one place the fixed V1 field
 * projection joins them into the actual wire request. No gate beyond the key
 * itself -- F6 has no separate execution flag, following the plan.
 */
export function createSourcingRunSearch(
  config: Pick<WorkflowsConfig, "crustDataApiKey">,
): SourcingRunSearchPort {
  if (config.crustDataApiKey === undefined) return unavailableSourcingRunSearch;

  const port = createCrustProfessionalSearch({
    apiKey: config.crustDataApiKey,
    fetchApi: fetch,
  });

  return Object.freeze({
    provider: "crust" as const,
    search: async (
      request: SourcingRunSearchRequest,
      context: SourcingRunSearchCallContext,
    ): Promise<SourcingRunSearchOutcome> => {
      // The compiler only ever produces the closed field/sort vocabulary the
      // wire schema accepts; the port itself re-validates every field with
      // `parseCrustProfessionalSearchRequest` before dispatch.
      const wireRequest = {
        fields: [...crustProfessionalSearchProjectionV1],
        filters: request.compiled.filters,
        limit: request.limit,
        sorts: request.compiled.sorts,
        ...(request.cursor === null || request.cursor === undefined
          ? {}
          : { cursor: request.cursor }),
      } as unknown as CrustAnySearchRequest;
      const outcome = await port.search(wireRequest, context);

      const metadata = Object.freeze({
        creditsUsedMilli: outcome.metadata.creditsUsedMilli,
      });

      if (outcome.outcome === "accepted") {
        return Object.freeze({
          cursorState: outcome.value.cursorState,
          dispatched: true,
          metadata,
          nextCursor: outcome.value.nextCursor,
          outcome: "accepted" as const,
          profiles: outcome.value.profiles,
          totalCount: outcome.value.totalCount,
        });
      }
      if (outcome.outcome === "ambiguous") {
        return Object.freeze({
          dispatched: true,
          metadata,
          outcome: "ambiguous" as const,
        });
      }
      return Object.freeze({
        dispatched: outcome.dispatched,
        errorCode: outcome.errorCode,
        metadata,
        outcome: "failed" as const,
      });
    },
  });
}
