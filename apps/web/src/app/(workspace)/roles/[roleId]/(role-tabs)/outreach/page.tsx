import { OutreachScreen } from "@/features/roles/components/outreach-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function RoleOutreachPage() {
  await requireMember();

  return <OutreachScreen />;
}
