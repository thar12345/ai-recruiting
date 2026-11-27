import {
  sampleCompanies,
  sampleRoles,
  type SampleRoleId,
} from "../sample-data/shared";

/** The sample role's title and the name of the company it belongs to. */
export function homeRoleLabel(roleId: SampleRoleId): {
  companyName: string;
  title: string;
} {
  const role = sampleRoles.find((candidate) => candidate.id === roleId);
  const company = sampleCompanies.find(
    (candidate) => candidate.id === role?.companyId,
  );

  return { companyName: company?.name ?? "", title: role?.title ?? "" };
}
