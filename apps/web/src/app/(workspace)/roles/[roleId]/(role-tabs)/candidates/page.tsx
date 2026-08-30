import { CandidatesScreen } from "@/features/roles/components/candidates-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function RoleCandidatesPage() {
  await requireMember();

  return <CandidatesScreen />;
}
