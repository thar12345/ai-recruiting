import type {
  ListSourcingPacksResult,
  LoadSourcingCandidateResult,
  LoadSourcingPackResult,
} from "@provena/application";

import type { CommandErrorCode, ToolFailure } from "../outcome-map.ts";

/**
 * How a pack read that did not succeed is told to the model. A pack that is
 * still being found or failed is a state conflict, so the model can say it is
 * not ready rather than that it is missing.
 */
export const packFailures = {
  sourcing_pack_forbidden: { code: "actor_forbidden", status: "refused" },
  sourcing_pack_not_found: { code: "not_found", status: "refused" },
  sourcing_pack_not_ready: { code: "state_conflict", status: "refused" },
  sourcing_pack_unavailable: { retryable: false, status: "unavailable" },
} as const satisfies Record<
  CommandErrorCode<
    | ListSourcingPacksResult
    | LoadSourcingCandidateResult
    | LoadSourcingPackResult
  >,
  ToolFailure
>;
