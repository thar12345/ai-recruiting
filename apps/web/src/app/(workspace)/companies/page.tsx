import { CompaniesScreen } from "@/features/companies/components/companies-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function CompaniesPage() {
  await requireMember();

  return <CompaniesScreen />;
}
