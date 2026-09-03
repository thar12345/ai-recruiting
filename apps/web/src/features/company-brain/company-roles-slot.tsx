import { loadCompanyRolesPanelData } from "@/features/company-brain/company-brain-data";
import { CompanyRolesTable } from "@/features/company-brain/company-roles-table";

export async function CompanyRolesSlot({ companyId }: { companyId: string }) {
  const state = await loadCompanyRolesPanelData(companyId);
  return <CompanyRolesTable state={state} />;
}
