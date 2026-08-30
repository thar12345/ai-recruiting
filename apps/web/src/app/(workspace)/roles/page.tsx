import { RolesScreen } from "@/features/roles/components/roles-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function RolesPage() {
  await requireMember();

  return <RolesScreen />;
}
