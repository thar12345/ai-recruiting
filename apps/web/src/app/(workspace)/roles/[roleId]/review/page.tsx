import { redirect } from "next/navigation";

import { requireMember } from "@/lib/auth/require-member";

/**
 * PRO-332 (D19). Candidate review lives on the Sourcing tab; this route is kept
 * for one release so a bookmark into the old review screen lands there. The old
 * pass, candidate, cursor and run have no equivalent and are dropped: every
 * decision is visible in the chat that found the candidate, and the Candidates
 * tab names that chat.
 */
export default async function RoleReviewPage(
  props: PageProps<"/roles/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  redirect(`/roles/${roleId}/sourcing`);
}
