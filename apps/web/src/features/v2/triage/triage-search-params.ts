import type { V2Focus } from "../kit/v2-focus-chips";
import {
  sampleCompanies,
  sampleRoles,
  type SampleCompanyId,
  type SampleRoleId,
} from "../sample-data/shared";

export type TriageView = "held" | "answered";

export type TriageSearchParams = {
  focus: V2Focus;
  view: TriageView;
};

type RawSearchParams = Readonly<Record<string, string | string[] | undefined>>;

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Reads the company, role and view a link opened Triage on. An unknown
 * company or view is ignored, a role of another company is dropped, and a role
 * alone implies its company.
 */
export function parseV2TriageSearchParams(
  params: RawSearchParams,
): TriageSearchParams {
  const view: TriageView =
    single(params.view) === "answered" ? "answered" : "held";
  const role = sampleRoles.find(
    (candidate) => candidate.id === single(params.role),
  );
  const company = sampleCompanies.find(
    (candidate) => candidate.id === single(params.company),
  );

  const companyId: SampleCompanyId | null =
    company?.id ?? role?.companyId ?? null;
  const roleId: SampleRoleId | null =
    role !== undefined && role.companyId === companyId ? role.id : null;

  return { focus: { companyId, roleId }, view };
}
