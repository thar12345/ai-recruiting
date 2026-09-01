import { RolesScreen } from "@/features/roles/components/roles-screen";
import { loadRolesPageData } from "@/features/roles/roles-page-data";
import { requireMember } from "@/lib/auth/require-member";
import type { RoleDashboardFilter } from "@provena/domain";
import { redirect } from "next/navigation";

function readRoleFilter(
  value: string | string[] | undefined,
): RoleDashboardFilter | null {
  if (value === undefined) return "active";
  if (value === "draft" || value === "archived") return value;
  return null;
}

export default async function RolesPage(props: PageProps<"/roles">) {
  await requireMember();
  const filter = readRoleFilter((await props.searchParams).status);
  if (filter === null) redirect("/roles");
  const state = await loadRolesPageData(filter);

  return <RolesScreen state={state} />;
}
