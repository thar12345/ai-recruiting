import { notFound } from "next/navigation";

import { ReviewScreen } from "@/features/roles/components/review-screen";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function RoleReviewPage(
  props: PageProps<"/roles/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const state = await loadRoleWorkspaceData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Role review data is unavailable.");
  }

  return (
    <ReviewScreen
      companyName={state.view.companyName}
      roleTitle={state.view.title}
    />
  );
}
