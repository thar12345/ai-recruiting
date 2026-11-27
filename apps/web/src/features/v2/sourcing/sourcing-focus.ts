import {
  sampleCompanies,
  sampleRoles,
  type SampleCompanyId,
  type SampleRoleId,
} from "../sample-data/shared";
import { sourcingViews, type SourcingView } from "../sample-data/sourcing";

export type SourcingFocus = {
  companyId: SampleCompanyId | null;
  roleId: SampleRoleId | null;
};

export type SourcingPreviewState = "loading" | "unavailable";

export type SourcingSearchParams = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

const defaultFocus = { companyId: "string", roleId: "fe" } as const;
const defaultView: SourcingView = "queue";

function single(
  value: string | readonly string[] | undefined,
): string | undefined {
  return typeof value === "string" ? value : value?.[0];
}

function firstRoleOf(companyId: SampleCompanyId): SampleRoleId | null {
  return sampleRoles.find((role) => role.companyId === companyId)?.id ?? null;
}

/**
 * Reads `?company=&role=&view=&state=`. Anything unknown falls back: no
 * company opens String's Founding Engineer, and a Role that belongs to another
 * Company falls back to that Company's first Role.
 */
export function parseSourcingSearchParams(params: SourcingSearchParams): {
  focus: SourcingFocus;
  previewState: SourcingPreviewState | null;
  view: SourcingView;
} {
  const company = sampleCompanies.find(
    (candidate) => candidate.id === single(params.company),
  );
  const role = sampleRoles.find(
    (candidate) => candidate.id === single(params.role),
  );
  const view = sourcingViews.find(
    (candidate) => candidate === single(params.view),
  );
  const state = single(params.state);

  let focus: SourcingFocus;
  if (company === undefined) {
    focus =
      role === undefined
        ? defaultFocus
        : { companyId: role.companyId, roleId: role.id };
  } else {
    focus = {
      companyId: company.id,
      roleId:
        role?.companyId === company.id ? role.id : firstRoleOf(company.id),
    };
  }

  return {
    focus,
    view: view ?? defaultView,
    previewState: state === "loading" || state === "unavailable" ? state : null,
  };
}
