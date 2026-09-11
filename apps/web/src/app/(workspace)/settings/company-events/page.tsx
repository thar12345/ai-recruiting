import { CompanyEventsScreen } from "@/features/settings/company-events/components/company-events-screen";
import { loadCompanyEventsData } from "@/features/settings/company-events/company-events-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function CompanyEventsPage() {
  await requireMember();
  return <CompanyEventsScreen view={await loadCompanyEventsData()} />;
}
