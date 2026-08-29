import { RoleWorkspaceHeader } from "@/features/roles/components/role-workspace-header";

export default async function RoleTabsLayout(
  props: LayoutProps<"/roles/[roleId]">,
) {
  const { roleId } = await props.params;

  return (
    <>
      <RoleWorkspaceHeader roleId={roleId} />
      {props.children}
    </>
  );
}
