import { Suspense } from "react";
import { notFound } from "next/navigation";

import { SourcingScreen } from "@/features/roles/components/sourcing/sourcing-screen";
import { SourcingSkeleton } from "@/features/roles/components/sourcing/sourcing-skeleton";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { loadSourcingWorkspaceData } from "@/features/roles/sourcing-data";
import { requireMember } from "@/lib/auth/require-member";

async function SourcingSection({ roleId }: { roleId: string }) {
  const [workspace, sourcing] = await Promise.all([
    loadRoleWorkspaceData(roleId),
    loadSourcingWorkspaceData(roleId),
  ]);

  if (workspace.status === "not_found" || sourcing.status === "not_found") {
    notFound();
  }
  if (workspace.status === "unavailable") {
    throw new Error("Role workspace data is unavailable.");
  }

  return (
    <SourcingScreen
      archived={workspace.view.status === "archived"}
      data={sourcing}
    />
  );
}

/**
 * The Role Sourcing tab now reads a Role's stored strategy instead of
 * rendering a client-only preview on fixtures. It is wrapped in its own
 * Suspense boundary so the tab shows a skeleton while its read is in flight
 * rather than blocking the route.
 */
export default async function RoleSourcingPage(
  props: PageProps<"/roles/[roleId]/sourcing">,
) {
  await requireMember();
  const { roleId } = await props.params;

  return (
    <Suspense fallback={<SourcingSkeleton />}>
      <SourcingSection roleId={roleId} />
    </Suspense>
  );
}
