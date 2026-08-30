import { CompanyScreen } from "@/features/companies/components/company-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function CompanyPage(
  props: PageProps<"/companies/[companyId]">,
) {
  await requireMember();
  const { companyId } = await props.params;

  return <CompanyScreen key={companyId} companyId={companyId} />;
}
