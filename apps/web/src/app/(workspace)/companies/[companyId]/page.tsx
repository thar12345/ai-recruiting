import { CompanyScreen } from "@/features/companies/components/company-screen";
import { CompanyStoredScreen } from "@/features/companies/components/company-stored-screen";
import { loadCompanyPageData } from "@/features/companies/company-page-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function CompanyPage(
  props: PageProps<"/companies/[companyId]">,
) {
  await requireMember();
  const { companyId } = await props.params;
  const stored = await loadCompanyPageData(companyId);

  // A Company that has no stored record still renders: the Brain and Roles
  // cards are fixture-backed and belong to another slice, so only the parts
  // this slice made real fall back.
  if (stored.status !== "ready") {
    return <CompanyScreen key={companyId} companyId={companyId} />;
  }

  return <CompanyStoredScreen key={companyId} view={stored.view} />;
}
