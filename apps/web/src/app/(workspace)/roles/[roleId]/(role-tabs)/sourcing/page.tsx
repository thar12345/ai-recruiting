import { Suspense } from "react";
import { notFound } from "next/navigation";

import { SourcingResults } from "@/features/roles/components/sourcing/sourcing-results";
import { SourcingScreen } from "@/features/roles/components/sourcing/sourcing-screen";
import {
  SourcingResultsSkeleton,
  SourcingSkeleton,
} from "@/features/roles/components/sourcing/sourcing-skeleton";
import { loadRoleWorkspaceData } from "@/features/roles/role-workspace-data";
import { loadSourcingResultsData } from "@/features/roles/sourcing-results-data";
import {
  parseSourcingResultsPage,
  sourcingResultsQuerySignature,
  type SourcingResultsPageQuery,
} from "@/features/roles/sourcing-results-view-model";
import { loadSourcingWorkspaceData } from "@/features/roles/sourcing-data";
import { loadSourcingActivationData } from "@/features/roles/sourcing-activation-data";
import { requireMember } from "@/lib/auth/require-member";
import { parseScopedId } from "@/features/roles/scoped-review-query";
import { loadCandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import { UnfinishedReviewRuns } from "@/features/roles/components/sourcing/unfinished-review-runs";

async function UnfinishedReviewRunsSection({
  beforeRunNumber,
  roleId,
}: {
  beforeRunNumber: number | null;
  roleId: string;
}) {
  const data = await loadCandidateReviewRunsData(roleId, beforeRunNumber);
  return <UnfinishedReviewRuns data={data} roleId={roleId} />;
}

async function SourcingResultsSection({
  page,
  roleId,
}: {
  page: SourcingResultsPageQuery &
    Readonly<{
      runId: string | null;
      runInvalid: boolean;
      querySignature: string;
    }>;
  roleId: string;
}) {
  const data = await loadSourcingResultsData(roleId, page);
  return (
    <SourcingResults
      data={data}
      roleId={roleId}
      query={page}
      querySignature={page.querySignature}
    />
  );
}

async function SourcingSection({
  resultsSection,
  roleId,
}: {
  resultsSection: React.ReactNode;
  roleId: string;
}) {
  const [workspace, sourcing, activation] = await Promise.all([
    loadRoleWorkspaceData(roleId),
    loadSourcingWorkspaceData(roleId),
    loadSourcingActivationData(roleId),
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
      activation={activation}
      data={sourcing}
      resultsSection={resultsSection}
    />
  );
}

/**
 * The Role Sourcing tab now reads a Role's stored strategy instead of
 * rendering a client-only preview on fixtures. It is wrapped in its own
 * Suspense boundary so the tab shows a skeleton while its read is in flight
 * rather than blocking the route. The results table below it is a second,
 * independent read behind its own Suspense boundary, keyed on the
 * URL-backed filtered page: a slow or failed
 * results page never blocks the strategy or Run cards above it.
 */
export default async function RoleSourcingPage(
  props: PageProps<"/roles/[roleId]/sourcing">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const pagination = parseSourcingResultsPage(searchParams);
  const parsedRun = parseScopedId(searchParams.run);
  const beforeReviewRun =
    typeof searchParams.reviewRunsBefore === "string" &&
    /^[1-9]\d{0,9}$/u.test(searchParams.reviewRunsBefore)
      ? Number(searchParams.reviewRunsBefore)
      : null;
  const page = Object.freeze({
    ...pagination,
    runId: parsedRun.kind === "valid" ? parsedRun.value : null,
    runInvalid: parsedRun.kind === "invalid",
    querySignature: sourcingResultsQuerySignature(searchParams),
  });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Suspense fallback={<SourcingSkeleton />}>
        <SourcingSection
          resultsSection={
            <Suspense fallback={<SourcingResultsSkeleton />}>
              <SourcingResultsSection page={page} roleId={roleId} />
            </Suspense>
          }
          roleId={roleId}
        />
      </Suspense>
      <Suspense fallback={null}>
        <UnfinishedReviewRunsSection
          beforeRunNumber={beforeReviewRun}
          roleId={roleId}
        />
      </Suspense>
    </div>
  );
}
