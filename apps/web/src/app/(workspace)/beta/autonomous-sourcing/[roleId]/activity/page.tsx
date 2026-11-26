import { notFound } from "next/navigation";

import { loadAutonomousSourcingActivityData } from "@/features/autonomous-sourcing/autonomous-sourcing-activity-data";
import { AutonomousSourcingActivityScreen } from "@/features/autonomous-sourcing/components/autonomous-sourcing-activity-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingActivityPage(
  props: PageProps<"/beta/autonomous-sourcing/[roleId]/activity">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const state = await loadAutonomousSourcingActivityData(roleId);

  if (state.status === "not_found") notFound();

  return <AutonomousSourcingActivityScreen state={state} />;
}
