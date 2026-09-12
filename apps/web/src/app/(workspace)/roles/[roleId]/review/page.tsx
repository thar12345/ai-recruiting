import { notFound } from "next/navigation";

import { loadSourcingResultsPanelData } from "@/features/roles/sourcing-results/sourcing-results-data";
import { SourcingReviewScreen } from "@/features/roles/sourcing-results/sourcing-review-screen";
import {
  parseExplicitRunId,
  parseSourcingResultsPage,
} from "@/features/roles/sourcing-results/sourcing-results-view";
import { requireMember } from "@/lib/auth/require-member";

export default async function RoleReviewPage(
  props: PageProps<"/roles/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const run = parseExplicitRunId(searchParams.runId);
  if (!run.explicit || run.runId === null) notFound();
  const state = await loadSourcingResultsPanelData(roleId, {
    explicit: true,
    page: parseSourcingResultsPage(searchParams.reviewPage),
    runId: run.runId,
    sort: "fit",
  });

  if (state.status === "not_found" || state.status === "selection_not_found") {
    notFound();
  }
  if (state.status === "unavailable") {
    throw new Error(
      `Role review data is unavailable (${state.correlationId}).`,
    );
  }
  if (state.panel.run === null) notFound();
  return <SourcingReviewScreen state={state.panel} />;
}
