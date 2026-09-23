import { notFound, redirect } from "next/navigation";

import { ReviewScreen } from "@/features/roles/components/review-screen";
import { loadCandidateReviewData } from "@/features/roles/candidate-review-data";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { requireMember } from "@/lib/auth/require-member";
import {
  candidateReviewHref,
  parseCandidateReviewQuery,
  parseScopedId,
} from "@/features/roles/scoped-review-query";

export default async function RoleReviewPage(
  props: PageProps<"/roles/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const parsedRun = parseScopedId(searchParams.run);
  const query = parseCandidateReviewQuery(searchParams);
  const state = await loadRoleWorkspaceData(roleId);

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Role review data is unavailable.");
  }

  if (parsedRun.kind === "absent") redirect(`/roles/${roleId}/sourcing`);
  if (query === null) notFound();
  const data = await loadCandidateReviewData(roleId, query);
  if (
    query.candidateId === null &&
    data.queue.outcome === "loaded" &&
    data.queue.queue.selectedResultId !== null
  ) {
    redirect(
      candidateReviewHref(roleId, {
        ...query,
        candidateId: data.queue.queue.selectedResultId,
      }),
    );
  }
  if (
    query.candidateId !== null &&
    data.queue.outcome === "selected_not_reviewable" &&
    !(
      data.queue.queue.nextResultId === null &&
      data.detail?.outcome === "loaded" &&
      data.detail.detail.decision !== null
    )
  ) {
    redirect(
      candidateReviewHref(roleId, {
        ...query,
        afterResultId: data.queue.queue.recoveryAfterResultId,
        candidateId: data.queue.queue.nextResultId,
      }),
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
