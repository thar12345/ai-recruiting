import { SourcingScreen } from "@/features/roles/components/sourcing-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function RoleSourcingPage() {
  await requireMember();

  return <SourcingScreen />;
}
