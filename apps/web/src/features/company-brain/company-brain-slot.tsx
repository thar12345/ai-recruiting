import { CompanyBrainPanel } from "@/features/company-brain/company-brain-panel";
import { loadCompanyBrainPanelData } from "@/features/company-brain/company-brain-data";

export async function CompanyBrainSlot({
  companyId,
  companySlug,
}: {
  companyId: string;
  companySlug: string;
}) {
  const state = await loadCompanyBrainPanelData(companyId);
  return <CompanyBrainPanel companySlug={companySlug} state={state} />;
}
