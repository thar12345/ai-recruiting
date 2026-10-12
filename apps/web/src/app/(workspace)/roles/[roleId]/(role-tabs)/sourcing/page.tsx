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
import {
  defaultSourcingStep,
  parseSourcingStep,
  reviewSummaryForThread,
  type SourcingStep,
} from "@/features/roles/sourcing-step-view-model";
import { loadSourcingWorkspaceData } from "@/features/roles/sourcing-data";
import { loadSourcingActivationData } from "@/features/roles/sourcing-activation-data";
import { requireMember } from "@/lib/auth/require-member";
import { parseScopedId, type ScopedId } from "@/features/roles/scoped-id";
import { loadCandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import { UnfinishedReviewRuns } from "@/features/roles/components/sourcing/unfinished-review-runs";
import { CalibrationCard } from "@/features/roles/components/sourcing/calibration-card";
import { loadSourcingCalibrationData } from "@/features/roles/sourcing-calibration-data";

/**
 * The id no chat has. A `?thread=` that is not even a UUID is read as a chat
 * that does not exist, so it shows the same "not found" notice on the default
 * chat that an unknown UUID does, rather than silently ignoring the parameter.
 */
const unknownThreadId = "00000000-0000-0000-0000-000000000000";

type SourcingPageQuery = SourcingResultsPageQuery &
  Readonly<{
    runId: string | null;
    runInvalid: boolean;
    step: SourcingStep | null;
    candidateId: string | null;
    querySignature: string;
  }>;

async function CalibrationSection({
  roleId,
  runId,
}: {
  roleId: string;
  runId: string | null;
}) {
  const data = await loadSourcingCalibrationData(roleId, runId);
  return <CalibrationCard data={data} roleId={roleId} />;
}

async function SourcingResultsSection({
  page,
  roleId,
  threadId,
}: {
  page: SourcingPageQuery;
  roleId: string;
  threadId: string | null;
}) {
  const data = await loadSourcingResultsData(roleId, threadId, page);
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
  beforeReviewRun,
  page,
  roleId,
  runParam,
  threadId,
  threadParam,
}: {
  beforeReviewRun: number | null;
  page: SourcingPageQuery;
  roleId: string;
  runParam: ScopedId;
  threadId: string | null;
  threadParam: string | null;
}) {
  const [workspace, sourcing, activation, reviewRuns] = await Promise.all([
    loadRoleWorkspaceData(roleId),
    loadSourcingWorkspaceData(roleId, threadId),
    loadSourcingActivationData(roleId, threadId),
    loadCandidateReviewRunsData(roleId, beforeReviewRun),
  ]);

  if (workspace.status === "not_found" || sourcing.status === "not_found") {
    notFound();
  }
  if (workspace.status === "unavailable") {
    throw new Error("Role workspace data is unavailable.");
  }

  // The chat that is actually shown, which is the Role's default chat when the
  // URL names none, so the default step and the count follow what is on screen.
  const viewedThreadId =
    sourcing.status === "ready" ? sourcing.view.threadId : null;
  const step = defaultSourcingStep({
    stepParam: page.step,
    runParam,
    threadId: viewedThreadId,
    reviewRuns,
  });
  const reviewCount =
    reviewSummaryForThread(reviewRuns, viewedThreadId, page.runId)
      ?.undecidedCount ?? 0;

  return (
    <SourcingScreen
      archived={workspace.view.status === "archived"}
      activation={activation}
      data={sourcing}
      pinStep={page.step === null && runParam.kind === "absent"}
      reviewCount={reviewCount}
      reviewRuns={
        <UnfinishedReviewRuns
          data={reviewRuns}
          roleId={roleId}
          threadParam={threadParam}
        />
      }
      resultsSection={
        step === "review" ? (
          <Suspense fallback={<SourcingResultsSkeleton />}>
            <SourcingResultsSection
              page={page}
              roleId={roleId}
              threadId={threadId}
            />
          </Suspense>
        ) : null
      }
      calibrationSection={
        step === "review" ? (
          <Suspense fallback={null}>
            <CalibrationSection roleId={roleId} runId={page.runId} />
          </Suspense>
        ) : null
      }
      step={step}
    />
  );
}

/**
 * The Role Sourcing tab reads a Role's stored strategy for the chat `?thread=`
 * names (the open chat with the most recent activity when it names none) and
 * scopes the cards and results beneath the chat strip to it. It is wrapped in
 * its own Suspense boundary so the tab shows a skeleton while its read is in
 * flight rather than blocking the route.
 *
 * PRO-358: the tab has two steps, `?step=setup|review`. An explicit step wins;
 * otherwise Review opens for a `?run=` or when the viewed chat has a completed
 * run with candidates still to decide. The unfinished-runs read joins the
 * section's reads, because the default step and the "to review" count come
 * from it. The results are a second, independent read behind their own
 * Suspense boundary, keyed on the URL-backed filtered page, and only the
 * Review step renders it: Set up never reads results, and a slow or failed
 * results page never blocks the cards above it. PRO-351: the Calibration card
 * is a third independent read, rendered under the results on Review only.
 */
export default async function RoleSourcingPage(
  props: PageProps<"/roles/[roleId]/sourcing">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const pagination = parseSourcingResultsPage(searchParams);
  const parsedRun = parseScopedId(searchParams.run);
  const parsedThread = parseScopedId(searchParams.thread);
  const parsedCandidate = parseScopedId(searchParams.candidate);
  const threadId =
    parsedThread.kind === "valid"
      ? parsedThread.value
      : parsedThread.kind === "invalid"
        ? unknownThreadId
        : null;
  const beforeReviewRun =
    typeof searchParams.reviewRunsBefore === "string" &&
    /^[1-9]\d{0,9}$/u.test(searchParams.reviewRunsBefore)
      ? Number(searchParams.reviewRunsBefore)
      : null;
  const page = Object.freeze({
    ...pagination,
    runId: parsedRun.kind === "valid" ? parsedRun.value : null,
    runInvalid: parsedRun.kind === "invalid",
    step: parseSourcingStep(searchParams.step),
    candidateId:
      parsedCandidate.kind === "valid" ? parsedCandidate.value : null,
    querySignature: sourcingResultsQuerySignature(searchParams),
  });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Suspense fallback={<SourcingSkeleton step={page.step} />}>
        <SourcingSection
          beforeReviewRun={beforeReviewRun}
          page={page}
          roleId={roleId}
          runParam={parsedRun}
          threadId={threadId}
          threadParam={
            parsedThread.kind === "valid" ? parsedThread.value : null
          }
        />
      </Suspense>
    </div>
  );
}
