import { redirect } from "next/navigation";

import { requireMember } from "@/lib/auth/require-member";

/**
 * PRO-332 (D19), PRO-486. The review screen is gone: candidates are decided
 * in the chat's pack panel, and the Sourcing tab is the landing that links to
 * the chat. This route is kept for one release so a bookmark into the old
 * screen lands on the tab. The old pass, candidate, cursor and run have no
 * equivalent and are dropped; the Candidates tab lists the Role's pipeline and
 * names the chat that found each candidate.
 */
export default async function RoleReviewPage(
  props: PageProps<"/roles/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  redirect(`/roles/${roleId}/sourcing`);
}
