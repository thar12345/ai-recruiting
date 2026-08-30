import { TriageScreen } from "@/features/triage/components/triage-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function TriagePage() {
  await requireMember();

  return <TriageScreen />;
}
