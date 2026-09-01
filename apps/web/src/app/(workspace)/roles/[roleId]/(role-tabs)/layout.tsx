import { RoleWorkspaceHeader } from "@/features/roles/components/role-workspace-header";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { notFound } from "next/navigation";

export default async function RoleTabsLayout(
  props: LayoutProps<"/roles/[roleId]">,
) {
  const { roleId } = await props.params;
  const state = await loadRoleWorkspaceData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Role workspace data is unavailable.");
  }

  return (
    <>
      <RoleWorkspaceHeader
        roleId={state.view.roleId}
        roleTitle={state.view.title}
        companyName={state.view.companyName}
        companySlug={state.view.companySlug}
        lifecycleStatus={state.view.status}
        tabGate={state.view.readiness.tabGate}
      />
      {props.children}
    </>
  );
}
