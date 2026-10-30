import { Suspense } from "react";
import { notFound } from "next/navigation";

import { SourcingResults } from "@/features/roles/components/sourcing/sourcing-results";
import { SourcingScreen } from "@/features/roles/components/sourcing/sourcing-screen";
import {
  CalibrationCardSkeleton,
  LinkedInImportCardSkeleton,
  SourcingResultsSkeleton,
  SourcingSkeleton,
} from "@/features/roles/components/sourcing/sourcing-skeleton";
import {
  loadRoleWorkspaceData,
  type RoleWorkspaceDataState,
} from "@/features/roles/role-workspace-data";
import {
  loadSourcingResultsData,
  loadSourcingReviewActor,
  type SourcingResultsData,
  type SourcingReviewActor,
} from "@/features/roles/sourcing-results-data";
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
import {
  loadSourcingWorkspaceData,
  type SourcingWorkspaceData,
} from "@/features/roles/sourcing-data";
import {
  loadSourcingActivationData,
  type SourcingActivationData,
} from "@/features/roles/sourcing-activation-data";
import { requireMember } from "@/lib/auth/require-member";
import { parseScopedId, type ScopedId } from "@/features/roles/scoped-id";
import {
  loadCandidateReviewRunsData,
  type CandidateReviewRunsData,
} from "@/features/roles/candidate-review-runs-data";
import { CalibrationCard } from "@/features/roles/components/sourcing/calibration-card";
import { LinkedInImportCard } from "@/features/roles/components/sourcing/linkedin-import-card";
import {
  loadLinkedInImportsData,
  loadLinkedInImportStatusData,
  type LinkedInImportsData,
  type LinkedInImportStatusData,
} from "@/features/roles/linkedin-import-data";
import {
  loadSourcingCalibrationData,
  type SourcingCalibrationData,
} from "@/features/roles/sourcing-calibration-data";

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

/** What the Review step reads beside the section's own reads. */
type ReviewReads = Readonly<{
  actor: Promise<SourcingReviewActor>;
  calibration: Promise<SourcingCalibrationData>;
  imports: Promise<LinkedInImportsData>;
  results: Promise<SourcingResultsData>;
}>;

/**
 * Keeps a read that starts before anything awaits it from becoming an
 * unhandled rejection when the section that would await it is never rendered
 * (a 404 or a different step). The rejection still reaches whoever awaits the
 * returned promise.
 */
function started<Value>(read: Promise<Value>): Promise<Value> {
  read.catch(() => undefined);
  return read;
}

/** The step the screen opens on, from the reads the default depends on. */
function openedStep(
  input: Readonly<{
    page: SourcingPageQuery;
    reviewRuns: CandidateReviewRunsData;
    runParam: ScopedId;
    sourcing: SourcingWorkspaceData;
  }>,
): SourcingStep {
  return defaultSourcingStep({
    stepParam: input.page.step,
    runParam: input.runParam,
    // The chat that is actually shown, which is the Role's default chat when
    // the URL names none, so the default step and the count follow what is on
    // screen.
    threadId:
      input.sourcing.status === "ready" ? input.sourcing.view.threadId : null,
    reviewRuns: input.reviewRuns,
  });
}

async function CalibrationSection({
  data,
  roleId,
}: {
  data: Promise<SourcingCalibrationData>;
  roleId: string;
}) {
  return <CalibrationCard data={await data} roleId={roleId} />;
}

async function LinkedInImportsSection({
  data,
  importActive,
  roleId,
}: {
  data: Promise<LinkedInImportsData>;
  importActive: boolean;
  roleId: string;
}) {
  return (
    <LinkedInImportCard
      data={await data}
      importActive={importActive}
      roleId={roleId}
    />
  );
}

async function SourcingResultsSection({
  actor: actorRead,
  data,
  importActive,
  page,
  reviewRuns,
  roleId,
}: {
  actor: Promise<SourcingReviewActor>;
  data: Promise<SourcingResultsData>;
  importActive: boolean;
  page: SourcingPageQuery;
  reviewRuns: CandidateReviewRunsData;
  roleId: string;
}) {
  const [results, actor] = await Promise.all([data, actorRead]);
  return (
    <SourcingResults
      actor={actor}
      candidateId={page.candidateId}
      data={results}
      importActive={importActive}
      reviewRuns={reviewRuns}
      roleId={roleId}
      query={page}
      querySignature={page.querySignature}
    />
  );
}

async function SourcingSection({
  activation: activationRead,
  importStatus: importStatusRead,
  page,
  reviewReads,
  reviewRuns: reviewRunsRead,
  roleId,
  runParam,
  sourcing: sourcingRead,
  workspace: workspaceRead,
}: {
  activation: Promise<SourcingActivationData>;
  importStatus: Promise<LinkedInImportStatusData>;
  page: SourcingPageQuery;
  reviewReads: Promise<ReviewReads | null>;
  reviewRuns: Promise<CandidateReviewRunsData>;
  roleId: string;
  runParam: ScopedId;
  sourcing: Promise<SourcingWorkspaceData>;
  workspace: Promise<RoleWorkspaceDataState>;
}) {
  const [workspace, sourcing, activation, reviewRuns, importStatus] =
    await Promise.all([
      workspaceRead,
      sourcingRead,
      activationRead,
      reviewRunsRead,
      importStatusRead,
    ]);

  if (workspace.status === "not_found" || sourcing.status === "not_found") {
    notFound();
  }
  if (workspace.status === "unavailable") {
    throw new Error("Role workspace data is unavailable.");
  }

  const step = openedStep({ page, reviewRuns, runParam, sourcing });
  const viewedThreadId =
    sourcing.status === "ready" ? sourcing.view.threadId : null;
  const reviewCount =
    reviewSummaryForThread(reviewRuns, viewedThreadId, page.runId)
      ?.undecidedCount ?? 0;
  const reads = step === "review" ? await reviewReads : null;
  // An unreadable status is read as no import in flight: the Imports card
  // still draws its own read, and the next poll corrects the page.
  const activeImport =
    importStatus.status === "ready" ? importStatus.active : null;
  const importActive = activeImport !== null;

  return (
    <SourcingScreen
      archived={workspace.view.status === "archived"}
      activation={activation}
      activeImport={
        activeImport === null
          ? null
          : { id: activeImport.importId, status: activeImport.runStatus }
      }
      data={sourcing}
      importsSection={
        reads !== null ? (
          <Suspense fallback={<LinkedInImportCardSkeleton />}>
            <LinkedInImportsSection
              data={reads.imports}
              importActive={importActive}
              roleId={roleId}
            />
          </Suspense>
        ) : null
      }
      pinStep={page.step === null && runParam.kind === "absent"}
      reviewCount={reviewCount}
      resultsSection={
        reads !== null ? (
          <Suspense fallback={<SourcingResultsSkeleton />}>
            <SourcingResultsSection
              actor={reads.actor}
              data={reads.results}
              importActive={importActive}
              page={page}
              reviewRuns={reviewRuns}
              roleId={roleId}
            />
          </Suspense>
        ) : null
      }
      calibrationSection={
        reads !== null ? (
          <Suspense fallback={<CalibrationCardSkeleton />}>
            <CalibrationSection data={reads.calibration} roleId={roleId} />
          </Suspense>
        ) : null
      }
      roleTitle={workspace.view.title}
      step={step}
    />
  );
}

/**
 * The Role Sourcing tab reads a Role's stored strategy for the chat `?thread=`
 * names (the open chat with the most recent activity when it names none) and
 * scopes the workspace beneath the chat selector to it. It is wrapped in
 * its own Suspense boundary so the tab shows a skeleton while its read is in
 * flight rather than blocking the route.
 *
 * PRO-358: the tab has two steps, `?step=setup|review`. An explicit step wins;
 * otherwise Review opens for a `?run=` or when the viewed chat has a completed
 * run with candidates still to decide. The unfinished-runs read joins the
 * section's reads, because the default step and the "to review" count come
 * from it; the same read feeds the Review step's run picker. The results are a
 * second, independent read behind their own Suspense boundary, and only the
 * Review step renders it: Set up never reads results, and a slow or failed
 * results page never blocks the chat selector and step switch. That boundary
 * is not keyed: a filter, band or page change keeps it mounted, and the
 * transition that carries the change keeps the rows on screen until the new
 * page streams in, so the controls that start the change carry their own
 * pending state rather than relying on a fallback. PRO-351: the Calibration
 * card is a third independent read, rendered under the results on Review
 * only; its fallback is a skeleton that holds the card's place.
 *
 * PRO-427: every read starts here, once, before any section awaits one. When
 * the URL fixes the step, the results and Calibration reads start with the
 * rest rather than after them; when the default decides it, they start as soon
 * as the strategy and unfinished-runs reads it depends on resolve, and not at
 * all on Set up.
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

  const workspace = started(loadRoleWorkspaceData(roleId));
  const sourcing = started(loadSourcingWorkspaceData(roleId, threadId));
  const activation = started(loadSourcingActivationData(roleId, threadId));
  const reviewRuns = started(
    loadCandidateReviewRunsData(roleId, beforeReviewRun),
  );
  const importStatus = started(loadLinkedInImportStatusData(roleId));
  const startReviewReads = (): ReviewReads =>
    Object.freeze({
      actor: started(loadSourcingReviewActor()),
      calibration: started(loadSourcingCalibrationData(roleId, page.runId)),
      imports: started(loadLinkedInImportsData(roleId)),
      results: started(loadSourcingResultsData(roleId, threadId, page)),
    });
  const knownStep =
    page.step ?? (parsedRun.kind !== "absent" ? "review" : null);
  const reviewReads = started(
    knownStep !== null
      ? Promise.resolve(knownStep === "review" ? startReviewReads() : null)
      : Promise.all([sourcing, reviewRuns]).then(([viewed, runs]) =>
          openedStep({
            page,
            reviewRuns: runs,
            runParam: parsedRun,
            sourcing: viewed,
          }) === "review"
            ? startReviewReads()
            : null,
        ),
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Suspense fallback={<SourcingSkeleton step={page.step} />}>
        <SourcingSection
          activation={activation}
          importStatus={importStatus}
          page={page}
          reviewReads={reviewReads}
          reviewRuns={reviewRuns}
          roleId={roleId}
          runParam={parsedRun}
          sourcing={sourcing}
          workspace={workspace}
        />
      </Suspense>
    </div>
  );
}
