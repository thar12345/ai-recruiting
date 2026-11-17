import type { CreateAgentProposedActionResult } from "@provena/application";

import type { ToolFailure } from "../outcome-map.ts";

/** What writing a Role proposal can refuse, by the proposal door's own outcome. */
export const roleProposalCreateFailures = {
  actor_forbidden: { code: "actor_forbidden", status: "refused" },
  idempotency_conflict: { code: "idempotency_conflict", status: "refused" },
  invalid_request: { code: "invalid_input", status: "refused" },
  not_found: { code: "not_found", status: "refused" },
  stale: { retryable: false, status: "unavailable" },
} as const satisfies Record<
  Exclude<CreateAgentProposedActionResult["outcome"], "created" | "replayed">,
  ToolFailure
>;

/** What reading a Role's activation state refuses. */
export const roleActivationReadFailures = {
  actor_forbidden: { code: "actor_forbidden", status: "refused" },
  role_not_found: { code: "not_found", status: "refused" },
} as const satisfies Record<"actor_forbidden" | "role_not_found", ToolFailure>;
