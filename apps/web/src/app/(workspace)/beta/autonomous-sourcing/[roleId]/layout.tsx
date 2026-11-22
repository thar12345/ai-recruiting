import { notFound } from "next/navigation";

import { AutonomousSourcingPauseBanner } from "@/features/autonomous-sourcing/components/autonomous-sourcing-pause-banner";
import { AutonomousSourcingCyclePanel } from "@/features/autonomous-sourcing/components/autonomous-sourcing-cycle-panel";
import { AutonomousSourcingRoleHeader } from "@/features/autonomous-sourcing/components/autonomous-sourcing-role-header";
import { AutonomousSourcingRoleNav } from "@/features/autonomous-sourcing/components/autonomous-sourcing-role-nav";
import { loadAutonomousSourcingRoleData } from "@/features/autonomous-sourcing/autonomous-sourcing-role-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingRoleLayout(
  props: LayoutProps<"/beta/autonomous-sourcing/[roleId]">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const state = await loadAutonomousSourcingRoleData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Autonomous sourcing Role data is unavailable.");
  }

  return (
    <div className="flex min-h-svh flex-col">
      <AutonomousSourcingRoleHeader view={state.view} />
      <AutonomousSourcingPauseBanner
        advance={state.view.advance}
        roleId={state.view.roleId}
      />
      <AutonomousSourcingCyclePanel view={state.view} />
      <AutonomousSourcingRoleNav roleId={state.view.roleId} />
      <div className="flex flex-col gap-4 p-4 sm:p-6">{props.children}</div>
    </div>
  );
}
