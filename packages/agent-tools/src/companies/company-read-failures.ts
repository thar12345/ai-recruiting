import type {
  LoadCompanyIdentityResult,
  LoadCompanyRolesResult,
} from "@provena/application";

import type { CommandErrorCode, ToolFailure } from "../outcome-map.ts";

export const companyReadFailures = {
  company_forbidden: { code: "actor_forbidden", status: "refused" },
  company_not_found: { code: "not_found", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadCompanyIdentityResult | LoadCompanyRolesResult>,
  ToolFailure
>;
