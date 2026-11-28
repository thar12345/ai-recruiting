import {
  sampleCompanies,
  sampleRoles,
  type SampleCompanyId,
  type SampleRoleId,
} from "@/features/v2/sample-data/shared";

/** The role's title and company, such as "Founding Engineer · String". */
export function v2ChatRoleLabel(roleId: SampleRoleId): string {
  const role = sampleRoles.find(({ id }) => id === roleId);
  const company = sampleCompanies.find(({ id }) => id === role?.companyId);

  return [role?.title, company?.name]
    .filter((part) => part !== undefined)
    .join(" · ");
}

export function v2ChatCompanyName(companyId: SampleCompanyId): string {
  return sampleCompanies.find(({ id }) => id === companyId)?.name ?? companyId;
}
