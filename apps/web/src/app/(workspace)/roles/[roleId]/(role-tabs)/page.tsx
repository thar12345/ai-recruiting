import { notFound } from "next/navigation";

import {
  RoleOverviewScreen,
  type RoleOverviewModel,
} from "@/features/roles/components/role-overview-screen";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function RoleOverviewPage(
  props: PageProps<"/roles/[roleId]">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const state = await loadRoleWorkspaceData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Role overview data is unavailable.");
  }

  const model = Object.freeze({
    lifecycleStatus: state.view.status,
    setup: Object.freeze({
      brainStatus: "empty",
      publishStatus: "blocked",
      transcriptStatus: "missing",
    }),
  }) satisfies RoleOverviewModel;

  return (
    <RoleOverviewScreen
      companyName={state.view.companyName}
      companySlug={state.view.companySlug}
      detailsAvailability="unavailable"
      model={model}
      readiness={state.view.readiness}
    />
  );
}
