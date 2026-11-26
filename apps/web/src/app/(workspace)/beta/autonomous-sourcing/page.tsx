import { loadAutonomousSourcingHomeData } from "@/features/autonomous-sourcing/autonomous-sourcing-data";
import { loadAutonomousSourcingPolicyData } from "@/features/autonomous-sourcing/autonomous-sourcing-policy-data";
import { AutonomousSourcingScreen } from "@/features/autonomous-sourcing/components/autonomous-sourcing-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingPage() {
  await requireMember();
  const [state, policy] = await Promise.all([
    loadAutonomousSourcingHomeData(),
    loadAutonomousSourcingPolicyData(),
  ]);

  return <AutonomousSourcingScreen policy={policy} state={state} />;
}
