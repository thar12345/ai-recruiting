import { notFound, redirect } from "next/navigation";

import { ReviewScreen } from "@/features/roles/components/review-screen";
import { loadCandidateReviewData } from "@/features/roles/candidate-review-data";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { requireMember } from "@/lib/auth/require-member";
import { parseScopedId } from "@/features/roles/scoped-review-query";

export default async function RoleReviewPage(
  props: PageProps<"/roles/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const parsedRun = parseScopedId(searchParams.run);
  const parsedCandidate = parseScopedId(searchParams.candidate);
  const run = parsedRun.kind === "valid" ? parsedRun.value : null;
  const candidate =
    parsedCandidate.kind === "valid" ? parsedCandidate.value : null;
  const state = await loadRoleWorkspaceData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Role review data is unavailable.");
  }

  if (parsedRun.kind === "absent") redirect(`/roles/${roleId}/sourcing`);
  if (run === null || parsedCandidate.kind === "invalid") notFound();
  const data = await loadCandidateReviewData(roleId, run, candidate);
  if (
    candidate === null &&
    data.queue.outcome === "loaded" &&
    data.queue.queue.selectedResultId !== null
  ) {
    redirect(
      `/roles/${roleId}/review?run=${run}&candidate=${data.queue.queue.selectedResultId}`,
    );
  }

  return (
    <ReviewScreen
      companyName={state.view.companyName}
      data={data}
      roleId={roleId}
      roleTitle={state.view.title}
    />
  );
}
