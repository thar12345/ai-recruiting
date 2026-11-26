import { notFound } from "next/navigation";

import { loadAutonomousSourcingSearchesData } from "@/features/autonomous-sourcing/autonomous-sourcing-searches-data";
import { AutonomousSourcingPersonaList } from "@/features/autonomous-sourcing/components/autonomous-sourcing-persona-list";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingSearchesPage(
  props: PageProps<"/beta/autonomous-sourcing/[roleId]/searches">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const state = await loadAutonomousSourcingSearchesData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Autonomous sourcing Searches data is unavailable.");
  }

  return <AutonomousSourcingPersonaList view={state.view} />;
}
