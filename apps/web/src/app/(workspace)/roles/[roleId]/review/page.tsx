import { redirect } from "next/navigation";

import { parseScopedId } from "@/features/roles/scoped-review-query";
import { requireMember } from "@/lib/auth/require-member";

/**
 * PRO-332 (D19). Candidate review lives on the Sourcing results section; this
 * route is kept for one release so a bookmark into the old review screen lands
 * on its run. The old pass, candidate and cursor have no equivalent and are
 * dropped: every decision is visible on the run, and Decision = Undecided is
 * one click.
 */
export default async function RoleReviewPage(
  props: PageProps<"/roles/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const run = parseScopedId(searchParams.run);
  if (run.kind !== "valid") redirect(`/roles/${roleId}/sourcing`);
  const thread = parseScopedId(searchParams.thread);
  const params = new URLSearchParams();
  if (thread.kind === "valid") params.set("thread", thread.value);
  params.set("run", run.value);
  redirect(`/roles/${roleId}/sourcing?${params.toString()}`);
}
