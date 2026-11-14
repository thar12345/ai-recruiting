import type { LoadRoleIdentityResult } from "@provena/application";

import type { CommandErrorCode, ToolFailure } from "../outcome-map.ts";

export const roleReadFailures = {
  role_not_found: { code: "not_found", status: "refused" },
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadRoleIdentityResult>,
  ToolFailure
>;
