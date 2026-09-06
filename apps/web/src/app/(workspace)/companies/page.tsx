import { CompaniesScreen } from "@/features/companies/components/companies-screen";
import { loadCompaniesPageData } from "@/features/companies/companies-page-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function CompaniesPage() {
  await requireMember();
  const state = await loadCompaniesPageData();

  return <CompaniesScreen state={state} />;
}
