import { CompanyBrainPanel } from "@/features/company-brain/company-brain-panel";
import { loadCompanyBrainPanelData } from "@/features/company-brain/company-brain-data";

export async function CompanyBrainSlot({ companyId }: { companyId: string }) {
  const state = await loadCompanyBrainPanelData(companyId);
  return <CompanyBrainPanel state={state} />;
}
