import { CompanyScreen } from "@/features/companies/components/company-screen";

export default async function CompanyPage(
  props: PageProps<"/companies/[companyId]">,
) {
  const { companyId } = await props.params;

  return <CompanyScreen key={companyId} companyId={companyId} />;
}
