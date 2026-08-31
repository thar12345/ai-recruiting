import { loadOutreachSendingData } from "@/features/outreach/sending-setup-data";
import { OutreachScreen } from "@/features/roles/components/outreach-screen";
import { requireMember } from "@/lib/auth/require-member";

/**
 * PRD V1-SCR-10. One route renders all five Outreach states; which one appears
 * is decided by the data this page loads, never by a different page.
 */
export default async function RoleOutreachPage(
  props: PageProps<"/roles/[roleId]/outreach">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const sending = await loadOutreachSendingData(roleId);

  return <OutreachScreen sending={sending} />;
}
