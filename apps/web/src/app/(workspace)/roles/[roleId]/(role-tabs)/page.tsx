import { RoleOverviewScreen } from "@/features/roles/components/role-overview-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function RoleOverviewPage() {
  await requireMember();

  return <RoleOverviewScreen />;
}
