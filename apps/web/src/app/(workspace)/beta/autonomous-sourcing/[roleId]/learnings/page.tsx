import { notFound } from "next/navigation";

import { loadAutonomousSourcingLearningsData } from "@/features/autonomous-sourcing/autonomous-sourcing-learnings-data";
import { loadAutonomousSourcingRoleBrainSuggestionsData } from "@/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-data";
import { AutonomousSourcingLearningsScreen } from "@/features/autonomous-sourcing/components/autonomous-sourcing-learnings-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingLearningsPage(
  props: PageProps<"/beta/autonomous-sourcing/[roleId]/learnings">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const [state, suggestions] = await Promise.all([
    loadAutonomousSourcingLearningsData(roleId),
    loadAutonomousSourcingRoleBrainSuggestionsData(roleId),
  ]);

  if (state.status === "not_found" || suggestions.status === "not_found") {
    notFound();
  }
  if (state.status === "unavailable") {
    throw new Error("Autonomous sourcing Learnings data is unavailable.");
  }

  return (
    <AutonomousSourcingLearningsScreen
      suggestions={suggestions}
      view={state.view}
    />
  );
}
