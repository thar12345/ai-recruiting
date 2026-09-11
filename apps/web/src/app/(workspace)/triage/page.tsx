import { TriageUnavailableScreen } from "@/features/triage/components/triage-unavailable-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function TriagePage() {
  await requireMember();

  return <TriageUnavailableScreen />;
}
