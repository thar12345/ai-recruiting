import { loadCampaignSequenceData } from "@/features/outreach/sequence-data";
import { loadOutreachSendingData } from "@/features/outreach/sending-setup-data";
import { OutreachScreen } from "@/features/roles/components/outreach-screen";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { requireMember } from "@/lib/auth/require-member";
import { notFound } from "next/navigation";

/**
 * PRD V1-SCR-10. One route renders all five Outreach states; which one appears
 * is decided by the data this page loads, never by a different page.
 *
 * The sending half and the sequence half are two loaders and two unions, so a
 * read that fails takes down one card rather than the tab.
 *
 * The Role's own identity is a third read rather than a third union: the
 * preview resolves `{role_title}` and `{company_name}` against it, and this
 * route's layout already refuses to render without it, so failing the same way
 * here adds no state a CPL can reach.
 */
export default async function RoleOutreachPage(
  props: PageProps<"/roles/[roleId]/outreach">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const [sending, sequence, workspace] = await Promise.all([
    loadOutreachSendingData(roleId),
    loadCampaignSequenceData(roleId),
    loadRoleWorkspaceData(roleId),
  ]);

  if (workspace.status === "not_found") notFound();
  if (workspace.status === "unavailable") {
    throw new Error("Role workspace data is unavailable.");
  }

  return (
    <OutreachScreen
      companyName={workspace.view.companyName}
      roleTitle={workspace.view.title}
      sequence={sequence}
      sending={sending}
    />
  );
}
