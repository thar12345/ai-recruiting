import { v2Href, v2Routes } from "@/features/v2/shell/routes";

import {
  sampleCompanies,
  sampleRoles,
  type SampleCompanyId,
  type SampleRoleId,
} from "../sample-data/shared";

/** The company whose connector is shown, and the role whose Brain, if any. */
export type McpFocus = {
  companyId: SampleCompanyId;
  roleId: SampleRoleId | null;
};

/** `pull-fails` makes Pull fresh context fail, to reach the error state. */
export type McpPreviewState = "default" | "pull-fails";

type QueryValue = string | readonly string[] | undefined;

const defaultCompanyId: SampleCompanyId = "string";

function single(value: QueryValue): string | undefined {
  return typeof value === "string" ? value : value?.[0];
}

/** The state `?state=` asks for. Anything else shows the sample connectors. */
export function parseMcpState(value: QueryValue): McpPreviewState {
  return single(value) === "pull-fails" ? "pull-fails" : "default";
}

/**
 * The company and role `?company=` and `?role=` name. An unknown or missing
 * company opens String, a role alone opens its own company, and a role from
 * another company is dropped, which leaves Company only.
 */
export function parseMcpFocus(company: QueryValue, role: QueryValue): McpFocus {
  const roleRecord = sampleRoles.find(
    (candidate) => candidate.id === single(role),
  );
  const companyId = sampleCompanies.find(
    (candidate) => candidate.id === single(company),
  )?.id;

  if (companyId === undefined) {
    return roleRecord === undefined
      ? { companyId: defaultCompanyId, roleId: null }
      : { companyId: roleRecord.companyId, roleId: roleRecord.id };
  }
  if (roleRecord === undefined || roleRecord.companyId !== companyId) {
    return { companyId, roleId: null };
  }

  return { companyId, roleId: roleRecord.id };
}

/** The address for a focus, keeping the preview state the page was opened with. */
export function mcpAddress(focus: McpFocus, state: McpPreviewState): string {
  const href = v2Href(v2Routes.mcp, {
    company: focus.companyId,
    role: focus.roleId ?? undefined,
  });

  return state === "default" ? href : `${href}&state=${state}`;
}
