"use client";

import {
  useActionState,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import type { Route } from "next";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArrowRightIcon,
  CheckIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  PlayIcon,
  PowerIcon,
  SparklesIcon,
  SquareIcon,
  Undo2Icon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { projectSourcingChecklistScan } from "@provena/application";
import {
  sourcingChatEstimatePeoplePagePriceMilli,
  sourcingRunBatchSizes,
  sourcingRunDefaultCreditCapMilli,
  sourcingRunRequestedMatchCounts,
  type SourcingRunBatchSize,
  type SourcingRunRequestedMatchCount,
} from "@provena/contracts";

import {
  activateRoleForSourcingAction,
  analyzeSourcingStrategyAction,
  findMoreSourcingMatchesAction,
  runSourcingSearchAction,
  setSourcingStrategyApprovalAction,
  stopSourcingRunAction,
} from "@/features/roles/sourcing-actions";
import {
  idleSourcingActivationActionState,
  idleSourcingAnalysisActionState,
  idleSourcingApprovalActionState,
  idleSourcingRunActionState,
  idleSourcingRunStopActionState,
  type SourcingAnalysisActionErrorCode,
  type SourcingAnalysisActionState,
  type SourcingApprovalActionState,
  type SourcingActivationActionState,
  type SourcingRunActionState,
  type SourcingRunStopActionState,
} from "@/features/roles/sourcing-action-state";
import { sourcingStepHref } from "@/features/roles/sourcing-step-view-model";
import type {
  SourcingAnalysisView,
  SourcingAnalyzeBlockedReason,
  SourcingApprovalBlockedReason,
  SourcingChatEstimateProjectionView,
  SourcingRunBlockedReason,
  SourcingRunSummaryView,
  SourcingUndoBlockedReason,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import type { SourcingActivationData } from "@/features/roles/sourcing-activation-data";
import {
  RoleTimeZoneField,
  useSuggestedTimeZone,
} from "@/features/roles/components/sourcing/role-time-zone-field";
import { cn } from "@/lib/utils";
import { SourcingAnalysisDialog } from "./sourcing-analysis-dialog";
import { useSourcingPollHold } from "./sourcing-status-poller";

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree, following `sourcing-strategy.tsx`.
type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

/** F5/F6's one combined disabled-reason vocabulary for Approve, Undo and Run
 * alike. */
type SourcingControlBlockedReason =
  | "archived"
  | "thread_archived"
  | SourcingApprovalBlockedReason
  | SourcingRunBlockedReason
  | SourcingUndoBlockedReason;

function blockedReasonText(
  t: Translate,
  reason: SourcingControlBlockedReason,
  isChecklist: boolean,
): string {
  switch (reason) {
    case "archived":
      return t("approval.blocked.archived");
    case "thread_archived":
      return t("approval.blocked.threadArchived");
    case "other_thread_run_active":
      // The footer names the chat with a link; where only a line of text
      // fits, it says which kind of search blocks without naming it.
      return t("run.blocked.otherThreadPlain");
    case "brain_not_approved":
      return t("approval.blocked.brainNotApproved");
    case "empty_strategy":
      return t("approval.blocked.emptyStrategy");
    case "not_approved":
      return isChecklist ? t("run.notApprovedChecklist") : t("run.notApproved");
    case "run_active":
      return t("approval.blocked.runActive");
  }
}

/** Every control is at least 44px tall on a phone, and compact again from `lg`. */
const touchTarget = "min-h-11 lg:min-h-0";

const approvalErrorKeys = {
  conflict: "conflict",
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "role-brain-not-approved": "roleBrainNotApproved",
  "role-locked": "roleLocked",
  "run-active": "runActive",
  "strategy-empty": "strategyEmpty",
  unavailable: "unavailable",
} as const;

/**
 * A refusal from approving or withdrawing. Success has no alert of its own:
 * the footer's status line reports what the approval now is, so a second
 * "approved" message never stacks beside it.
 */
function ApprovalFeedback({
  id,
  state,
  t,
}: Readonly<{
  id: string;
  state: SourcingApprovalActionState;
  t: Translate;
}>) {
  if (state.status !== "error") return null;
  return (
    <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("approval.feedback.refusedTitle")}</AlertTitle>
      <AlertDescription>
        {t(`approval.feedback.${approvalErrorKeys[state.code]}`)}
      </AlertDescription>
    </Alert>
  );
}

const analysisErrorKeys = {
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "role-brain-not-approved": "roleBrainNotApproved",
  "role-locked": "roleLocked",
  "strategy-empty": "strategyEmpty",
  "strategy-not-checklist": "strategyNotChecklist",
  "turn-in-flight": "turnInFlight",
  unavailable: "unavailable",
} as const satisfies Record<SourcingAnalysisActionErrorCode, string>;

/**
 * A refusal from asking for an analysis. A queued analysis has no alert of
 * its own: the dialog it opens shows it running and then its result, and the
 * caption beside the button says where it stands.
 */
function AnalysisFeedback({
  id,
  state,
  t,
}: Readonly<{
  id: string;
  state: SourcingAnalysisActionState;
  t: Translate;
}>) {
  if (state.status !== "error") return null;
  return (
    <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("analysis.feedback.refusedTitle")}</AlertTitle>
      <AlertDescription>
        {t(`analysis.feedback.${analysisErrorKeys[state.code]}`)}
      </AlertDescription>
    </Alert>
  );
}

function analyzeBlockedText(
  t: Translate,
  reason: "archived" | "thread_archived" | SourcingAnalyzeBlockedReason,
): string {
  switch (reason) {
    case "archived":
      return t("analysis.blocked.archived");
    case "thread_archived":
      return t("analysis.blocked.threadArchived");
    case "brain_not_approved":
      return t("analysis.blocked.brainNotApproved");
    case "empty_strategy":
      return t("analysis.blocked.emptyStrategy");
    case "not_checklist":
      return t("analysis.blocked.notChecklist");
    case "turn_active":
      return t("analysis.blocked.turnActive");
  }
}

/** The analysis a press of Analyze is about to create, shown in the dialog
 * until the route carries the queued turn, so a finished analysis of an
 * earlier checklist never stands in for the one being made. */
function queuedAnalysisView(view: SourcingWorkspaceView): SourcingAnalysisView {
  return {
    appliedCount: 0,
    baseVersionNumber: view.versionMeta?.versionNumber ?? null,
    errorCode: null,
    facts: null,
    isCurrent: true,
    progressLabel: "queued",
    status: "running",
    suggestions: [],
    summary: null,
    turnId: "queued",
    verdict: null,
  };
}

const runErrorKeys = {
  conflict: "conflict",
  "continuation-unavailable": "continuationUnavailable",
  "credit-cap-acknowledgement-required": "creditCapAcknowledgementRequired",
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "pool-changed": "poolChanged",
  "role-brain-not-approved": "roleBrainNotApproved",
  "role-locked": "roleLocked",
  "run-active": "runActive",
  "strategy-not-approved": "strategyNotApproved",
  unavailable: "unavailable",
} as const;

/**
 * A refusal from requesting a run, mirroring `ApprovalFeedback`. A queued
 * request has no alert: the status line reports queued, running or settled
 * once the route revalidates.
 */
function RunRequestFeedback({
  id,
  state,
  t,
}: Readonly<{ id: string; state: SourcingRunActionState; t: Translate }>) {
  if (state.status !== "error") return null;
  return (
    <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>
        {t(`run.error.${runErrorKeys[state.code]}`)}
      </AlertDescription>
    </Alert>
  );
}

const runStopErrorKeys = {
  "already-finished": "alreadyFinished",
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "not-stoppable": "notStoppable",
  "role-locked": "roleLocked",
  unavailable: "unavailable",
} as const;

/**
 * What pressing Stop search reported. A stopped search and one that had
 * already finished are information, not failures, so they are a status; the
 * status line itself has moved on to the previous run by the time they show.
 */
function RunStopFeedback({
  id,
  state,
  t,
}: Readonly<{ id: string; state: SourcingRunStopActionState; t: Translate }>) {
  if (state.status === "idle") return null;
  if (state.status === "stopped") {
    return (
      <Alert id={id} role="status">
        <AlertDescription>{t("run.stopped")}</AlertDescription>
      </Alert>
    );
  }
  const text = t(`run.stopError.${runStopErrorKeys[state.code]}`);
  return state.code === "already-finished" ? (
    <Alert id={id} role="status">
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  ) : (
    <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}

const runFailureKeys = {
  configuration_unavailable: "configurationUnavailable",
  provider_authentication_failed: "providerAuthenticationFailed",
  provider_credits_exhausted: "providerCreditsExhausted",
  provider_invalid_request: "providerInvalidRequest",
  provider_not_entitled: "providerNotEntitled",
  provider_rate_limited: "providerRateLimited",
  provider_response_invalid: "providerResponseInvalid",
  provider_timeout: "providerTimeout",
  provider_unavailable: "providerUnavailable",
  role_inactive: "roleInactive",
  sourcing_run_spec_invalid: "sourcingRunSpecInvalid",
  sourcing_scoring_incomplete: "sourcingScoringIncomplete",
  sourcing_search_outcome_unknown: "sourcingSearchOutcomeUnknown",
  workflow_retries_exhausted: "workflowRetriesExhausted",
} as const;

/** Named failure states for `latestRun.failureCode`; anything unrecognised
 * (or a `failed`/`cancelled` run without one) reads as the generic fallback,
 * following the campaign copy draft card's six-failure-plus-fallback shape. */
function runFailureText(t: Translate, failureCode: string | null): string {
  if (failureCode !== null && failureCode in runFailureKeys) {
    return t(
      `run.failed.${runFailureKeys[failureCode as keyof typeof runFailureKeys]}`,
    );
  }
  return t("run.failed.unknown");
}

const stopReasonKeys = {
  target_reached: "targetReached",
  pool_exhausted: "poolExhausted",
  credit_cap: "creditCap",
  page_cap: "pageCap",
  import_complete: "importComplete",
  failed: "failed",
} as const;

function stopReasonText(
  t: Translate,
  stopReason: SourcingRunSummaryView["stopReason"],
): string {
  if (stopReason === null) return "";
  return t(`run.stopReason.${stopReasonKeys[stopReason]}`);
}

/**
 * S6 (PRO-305, D16). While the evaluation worker is judging, a checklist
 * scan or rescore that still has code survivors awaiting the AI judge says
 * so: the match counts already shown include those survivors as provisional
 * matches and can drop once the verdicts land. Without any awaiting row this
 * is the same "Scoring candidates…" line every other evaluation reads.
 */
function scoringText(t: Translate, run: SourcingRunSummaryView): string {
  return run.pendingJudgementCount > 0
    ? t("run.scoringJudgement", { pendingCount: run.pendingJudgementCount })
    : t("run.scoring");
}

/**
 * S5a (PRO-303). A rescore's own status line: it never scans a provider page
 * (`requestedMatchCount`, `poolTotalCount` and `stopReason` are all null by
 * the door's own shape check), so it reads its `recheckedCount`/
 * `notRecheckedCount` and current band totals instead of the paged-scan
 * copy `runStatusText` otherwise falls back to.
 */
function rescoreStatusText(t: Translate, run: SourcingRunSummaryView): string {
  switch (run.status) {
    case "queued":
      return t("run.rescoreQueued");
    case "running":
    case "partially_completed":
      return t("run.rescoreRunning", {
        recheckedCount: run.recheckedCount ?? 0,
      });
    case "evaluating":
      return scoringText(t, run);
    case "completed":
      return t("run.rescoreCompleted", {
        hasNotRechecked:
          run.notRecheckedCount !== null && run.notRecheckedCount > 0
            ? "true"
            : "false",
        matchCount: run.matchCount ?? 0,
        nearMissCount: run.nearMissCount ?? 0,
        notRecheckedCount: run.notRecheckedCount ?? 0,
        recheckedCount: run.recheckedCount ?? 0,
      });
    case "failed":
      return runFailureText(t, run.failureCode);
    case "cancelled":
      return t("run.cancelled");
  }
}

/**
 * The footer's status line for the newest run: what it is doing or found.
 *
 * S2 (PRO-301): a paged (checklist scan) run -- `requestedMatchCount` is
 * non-null -- reports scan progress and, once settled, its stop reason and
 * credit spend (or "unknown" when the provider never reported a cost)
 * instead of the legacy single-request copy.
 *
 * S5a (PRO-303): a `rescore` lineage member delegates to `rescoreStatusText`
 * above -- it is never paged, so the `isPaged` branch below would otherwise
 * wrongly read it as a legacy single-request run. A `continuation` stays
 * paged (it always has `requestedMatchCount` and `pageSize`) and keeps the
 * existing scan copy while running, but a completed one reports what it
 * actually added rather than repeating the pool/stop-reason framing: a
 * continuation's own `scannedCount` counts only its newly scanned pages
 * (carried rows never touch `sourcing_run_pages`), while `matchCount`/
 * `nearMissCount` are the lineage-wide totals after this continuation, which
 * already include everything carried forward.
 */
function runStatusText(t: Translate, run: SourcingRunSummaryView): string {
  if (run.lineageKind === "rescore") return rescoreStatusText(t, run);
  const isPaged = run.requestedMatchCount !== null;
  switch (run.status) {
    case "queued":
      return t("run.queued");
    case "running":
    case "partially_completed":
      if (!isPaged) return t("run.running");
      return t("run.scanRunning", {
        hasPool: run.poolTotalCount === null ? "false" : "true",
        matchCount: run.matchCount ?? 0,
        poolTotalCount: run.poolTotalCount ?? 0,
        scannedCount: run.scannedCount ?? 0,
      });
    case "evaluating":
      return scoringText(t, run);
    case "completed":
      if (!isPaged) {
        return t("run.completed", {
          netNewCount: run.netNewCount,
          returnedCount: run.returnedCount,
        });
      }
      if (run.lineageKind === "continuation") {
        return t("run.continuationCompleted", {
          matchCount: run.matchCount ?? 0,
          nearMissCount: run.nearMissCount ?? 0,
          scannedCount: run.scannedCount ?? 0,
          stopReasonText: stopReasonText(t, run.stopReason),
        });
      }
      return t("run.scanCompleted", {
        companyCreditsDisplay: (run.companyCreditsUsedMilli / 1000).toFixed(1),
        creditsDisplay:
          run.creditsUsedMilli === null
            ? ""
            : (
                (run.creditsUsedMilli + run.companyCreditsUsedMilli) /
                1000
              ).toFixed(1),
        creditsKnown: run.creditsKnown ? "true" : "false",
        hasCompanyCredits: run.companyCreditsUsedMilli > 0 ? "true" : "false",
        hasPool: run.poolTotalCount === null ? "false" : "true",
        matchCount: run.matchCount ?? 0,
        nearMissCount: run.nearMissCount ?? 0,
        peopleCreditsDisplay:
          run.creditsUsedMilli === null
            ? ""
            : (run.creditsUsedMilli / 1000).toFixed(1),
        poolTotalCount: run.poolTotalCount ?? 0,
        scannedCount: run.scannedCount ?? 0,
        stopReasonText: stopReasonText(t, run.stopReason),
      });
    case "failed":
      return isPaged && run.scannedCount !== null && run.scannedCount > 0
        ? t("run.scanFailedPrefix", { scannedCount: run.scannedCount }) +
            runFailureText(t, run.failureCode)
        : runFailureText(t, run.failureCode);
    case "cancelled":
      return t("run.cancelled");
  }
}

const activationReasonKeys = {
  ready: "ready",
  active: "active",
  role_inactive: "roleInactive",
  company_inactive: "companyInactive",
  role_brain_not_approved: "roleBrainNotApproved",
  strategy_not_approved: "strategyNotApproved",
  strategy_empty: "strategyEmpty",
} as const;

const activationErrorKeys = {
  "invalid-request": "invalidRequest",
  conflict: "conflict",
  "not-found": "notFound",
  "role-inactive": "roleInactive",
  "company-inactive": "companyInactive",
  "time-zone-missing": "timeZoneMissing",
  "role-brain-not-approved": "roleBrainNotApproved",
  "strategy-not-approved": "strategyNotApproved",
  "strategy-empty": "strategyEmpty",
  unavailable: "unavailable",
} as const;

/** A refusal from activating. Success is the status line's, not an alert. */
function ActivationFeedback({
  id,
  state,
  t,
}: Readonly<{
  id: string;
  state: SourcingActivationActionState;
  t: Translate;
}>) {
  if (state.status !== "error") return null;
  return (
    <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
      <AlertDescription>
        {t(`activation.error.${activationErrorKeys[state.code]}`)}
      </AlertDescription>
    </Alert>
  );
}

/**
 * PRO-327. A Role activates from the chat being viewed, so this chat's own
 * strategy must be approved. When it is not but another open chat's is, the
 * card says so and links there rather than leaving the Member to look.
 */
function OtherApprovedThreadNote({
  id,
  roleId,
  thread,
}: Readonly<{
  id: string;
  roleId: string;
  thread: NonNullable<SourcingWorkspaceView["otherApprovedThread"]>;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <p className="type-caption text-muted-foreground" id={id}>
      {t.rich("activation.otherThreadApproved", {
        chat: (chunks) => (
          <Link
            className="underline underline-offset-2"
            href={`/roles/${roleId}/sourcing?thread=${thread.id}` as Route}
          >
            {chunks}
          </Link>
        ),
        title: thread.title ?? t("threads.untitled"),
      })}
    </p>
  );
}

/**
 * PRO-327. The Role's one active search runs in a different chat: Run and
 * Find N more here wait for it, and the line says whose it is and links there.
 */
function OtherThreadRunNote({
  id,
  roleId,
  run,
}: Readonly<{
  id: string;
  roleId: string;
  run: NonNullable<SourcingWorkspaceView["activeRun"]>;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <p className="type-caption text-muted-foreground" id={id}>
      {t.rich("run.blocked.otherThread", {
        chat: (chunks) => (
          <Link
            className="underline underline-offset-2"
            href={`/roles/${roleId}/sourcing?thread=${run.strategyId}` as Route}
          >
            {chunks}
          </Link>
        ),
        title: run.threadTitle ?? t("threads.untitled"),
      })}
    </p>
  );
}

/**
 * The activation row. It is only rendered while the Role is not Active, and
 * offers a button only when the Role itself still needs activating -- a Role
 * that is Active under an inactive Company states the Company's reason and has
 * nothing to press. The action state lives in the footer, so the outcome
 * outlives this row, which unmounts once the Role is Active.
 */
function SourcingActivationRow({
  activateShown,
  activation,
  formAction,
  otherApprovedThread,
  pending,
  primary,
}: Readonly<{
  activateShown: boolean;
  activation: SourcingActivationData;
  formAction: (formData: FormData) => void;
  otherApprovedThread: SourcingWorkspaceView["otherApprovedThread"];
  pending: boolean;
  primary: FooterPrimary;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const reasonId = useId();
  const otherThreadId = useId();
  const timeZoneId = useId();
  const timeZoneDescriptionId = useId();
  const view = activation.status === "ready" ? activation.view : null;
  const suggestedTimeZone = useSuggestedTimeZone(view?.timeZone ?? null);
  // `undefined` means the Member has not touched the field, so the stored or
  // browser suggestion shows; a cleared field is an explicit `null`.
  const [chosenTimeZone, setChosenTimeZone] = useState<
    string | null | undefined
  >(undefined);
  const timeZone =
    chosenTimeZone === undefined ? suggestedTimeZone : chosenTimeZone;
  const canActivate =
    view?.readiness === "ready" &&
    view.roleStatus === "draft" &&
    timeZone !== null &&
    view.roleBrainVersionId !== null &&
    view.strategyId !== null &&
    view.strategyVersionId !== null &&
    view.strategyLockVersion !== null;
  const activateVariant =
    primary === "activate" ? ("default" as const) : ("outline" as const);
  const reason =
    view === null
      ? t("activation.unavailable")
      : t(`activation.reason.${activationReasonKeys[view.readiness]}`);
  return (
    <form
      action={formAction}
      aria-busy={pending}
      className="flex flex-col gap-3"
    >
      <input name="roleId" type="hidden" value={view?.roleId ?? ""} />
      <input
        name="roleLockVersion"
        type="hidden"
        value={view?.roleLockVersion ?? ""}
      />
      <input name="timeZone" type="hidden" value={timeZone ?? ""} />
      <input name="companyId" type="hidden" value={view?.companyId ?? ""} />
      <input
        name="roleBrainVersionId"
        type="hidden"
        value={view?.roleBrainVersionId ?? ""}
      />
      <input
        name="companyBrainVersionId"
        type="hidden"
        value={view?.companyBrainVersionId ?? ""}
      />
      <input name="strategyId" type="hidden" value={view?.strategyId ?? ""} />
      <input
        name="strategyVersionId"
        type="hidden"
        value={view?.strategyVersionId ?? ""}
      />
      <input
        name="strategyLockVersion"
        type="hidden"
        value={view?.strategyLockVersion ?? ""}
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <h3 className="type-label">{t("activation.title")}</h3>
        <p className="type-caption text-muted-foreground" id={reasonId}>
          {reason}
        </p>
        {view !== null &&
        view.roleStatus === "draft" &&
        view.readiness !== "ready" &&
        otherApprovedThread !== null ? (
          <OtherApprovedThreadNote
            id={otherThreadId}
            roleId={view.roleId}
            thread={otherApprovedThread}
          />
        ) : null}
      </div>
      {activateShown ? (
        <div className="flex flex-wrap items-end gap-2">
          {view?.roleStatus === "draft" ? (
            <RoleTimeZoneField
              describedById={timeZoneDescriptionId}
              disabled={pending}
              id={timeZoneId}
              inputClassName={touchTarget}
              value={timeZone}
              onValueChange={setChosenTimeZone}
            />
          ) : null}
          <Button
            aria-describedby={reasonId}
            className={touchTarget}
            disabled={!canActivate || pending}
            type="submit"
            variant={activateVariant}
          >
            <PowerIcon aria-hidden="true" data-icon="inline-start" />
            {pending ? t("activation.pending") : t("activation.activate")}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

/**
 * Why Run is disabled, in words, or null when the status line or the other
 * chat's note already says it: another chat's search names that chat, and
 * this chat's own search is the status line's progress.
 */
function runDisabledReasonText(
  t: Translate,
  readOnlyReason: "archived" | "thread_archived" | null,
  roleActive: boolean,
  runBlockedReason: SourcingRunBlockedReason | null,
  isChecklist: boolean,
): string | null {
  if (readOnlyReason !== null) {
    return blockedReasonText(t, readOnlyReason, isChecklist);
  }
  if (!roleActive) return t("run.roleInactive");
  if (
    runBlockedReason === null ||
    runBlockedReason === "other_thread_run_active" ||
    runBlockedReason === "run_active"
  ) {
    return null;
  }
  return blockedReasonText(t, runBlockedReason, isChecklist);
}

/**
 * S4 (PRO-304). Re-projects the footer's own estimate for whatever
 * "Matches to find" count the CPL currently has selected, through the same
 * pure `projectSourcingChecklistScan` the estimate itself was computed with.
 * Null when there is no estimate yet, or its sample found zero matches -- a
 * rate of zero cannot project a page count.
 */
function estimateProjectionForCount(
  estimate: SourcingWorkspaceView["latestEstimate"],
  requestedMatchCount: number,
): SourcingChatEstimateProjectionView | null {
  if (estimate === null) return null;
  const matchesPer100 =
    estimate.sampleSize > 0
      ? (estimate.matchCount * 100) / estimate.sampleSize
      : 0;
  return projectSourcingChecklistScan({
    companyCreditsPerPageMilli: estimate.companyCreditsMilli,
    matchesPer100,
    pageCreditsMilli: sourcingChatEstimatePeoplePagePriceMilli,
    requestedMatchCount,
  });
}

/**
 * "~18,500 in pool · 24% of a 100-person sample passed · about 13 credits for
 * 50 matches" -- mirrors `sourcing-chat.tsx`'s own estimate line, but its
 * `projection` is this card's own re-projection for the currently selected
 * "Matches to find" count rather than the estimate's stored default of 50.
 */
function runEstimateText(
  t: Translate,
  estimate: NonNullable<SourcingWorkspaceView["latestEstimate"]>,
  projection: SourcingChatEstimateProjectionView | null,
): string {
  const pct =
    estimate.sampleSize > 0
      ? Math.round((estimate.matchCount / estimate.sampleSize) * 100)
      : 0;
  const parts: string[] = [];
  if (estimate.totalCount !== null) {
    parts.push(
      estimate.totalCountRelation === null
        ? t("run.estimate.pool", { count: estimate.totalCount })
        : t("run.estimate.poolAtLeast", { count: estimate.totalCount }),
    );
  }
  parts.push(
    estimate.matchCount === 0
      ? t("run.estimate.noMatches", { sampleSize: estimate.sampleSize })
      : t("run.estimate.matchRate", { pct, sampleSize: estimate.sampleSize }),
  );
  if (projection !== null) {
    parts.push(
      t("run.estimate.projection", {
        credits: Math.round(projection.creditsMilli / 1000),
        matches: projection.requestedMatchCount,
      }),
    );
  }
  return parts.join(" · ");
}

export type FooterPrimary =
  "approve" | "activate" | "review" | "run" | "runAgain" | null;

/**
 * The one filled button for a state, or none. Whatever else renders is
 * `outline` (or Undo's `link`), so a Member always sees a single next step:
 * a search in progress leaves none, a read-only chat leaves only Review, and
 * otherwise the first unmet step wins -- approve, activate, review what is
 * waiting, then run.
 */
export function primaryAction(
  state: Readonly<{
    activateShown: boolean;
    approved: boolean;
    hasRun: boolean;
    ownRunActive: boolean;
    readOnly: boolean;
    reviewCount: number;
  }>,
): FooterPrimary {
  if (state.ownRunActive) return null;
  if (state.readOnly) return state.reviewCount > 0 ? "review" : null;
  if (!state.approved) return "approve";
  if (state.activateShown) return "activate";
  if (state.reviewCount > 0) return "review";
  return state.hasRun ? "runAgain" : "run";
}

/**
 * The Set up step's pinned footer, rendered at the foot of the checklist or
 * strategy card: the only place a Member approves, activates, runs, finds more
 * or moves on to review, with one filled button for the state (see
 * `primaryAction`).
 *
 * One form approves the current strategy version or undoes an existing
 * approval -- one button whose label and hidden `approved` field invert
 * depending on `view.approval`. A second form activates the Role, only while
 * it is not Active. A third requests one bounded sourcing search: it posts
 * identifiers and the chosen batch size only, and is disabled for the same
 * reasons `request_sourcing_run` itself would refuse. A fourth, shown only
 * when it is available, finds more matches on the newest completed run.
 * The workspace shell polls the route while `view.runActive` is true, on
 * either step, so a queued or running search settles without a manual reload.
 *
 * One `role="status"` line states what the approval, the newest run or the
 * activation now is, so a result is announced where it changes instead of
 * stacking a success alert per action; refusals keep their own
 * `role="alert"`.
 *
 * S4 (PRO-304). Before submitting, Run re-projects the current estimate for
 * the selected "Matches to find" count; when that projection exceeds the
 * fixed credit cap, it opens a confirmation dialog instead of submitting
 * directly. The dialog's own form duplicates the footer's hidden fields plus
 * an `acknowledgeCreditCap` flag the server itself requires whenever its own
 * re-projection agrees the cap would be exceeded -- the cap stays at 250
 * credits regardless of what the CPL confirms.
 */
export function SourcingActionFooter({
  activation,
  archived: roleArchived,
  reviewCount,
  roleTitle,
  view,
}: Readonly<{
  activation: SourcingActivationData;
  archived: boolean;
  reviewCount: number;
  roleTitle: string;
  view: SourcingWorkspaceView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const format = useFormatter();
  const search = useSearchParams()?.toString() ?? "";
  // PRO-327: an archived chat is as read-only as an archived Role, with its
  // own reason.
  const readOnlyReason = roleArchived
    ? ("archived" as const)
    : view.threadArchived
      ? ("thread_archived" as const)
      : null;
  const archived = readOnlyReason !== null;
  const otherThreadRun =
    view.runBlockedReason === "other_thread_run_active" ? view.activeRun : null;
  const ownRunActive =
    view.runActive && view.runBlockedReason !== "other_thread_run_active";
  // A rescore spends no credit and a single-shot search has nothing to stop
  // once it is running, so neither offers Stop; the door refuses both too.
  const stoppableRun =
    ownRunActive &&
    !archived &&
    view.activeRun !== null &&
    view.activeRun.ownedByViewedThread &&
    !(
      view.latestRun?.id === view.activeRun.runId &&
      (view.latestRun.lineageKind === "rescore" ||
        (view.latestRun.requestedMatchCount === null &&
          view.latestRun.status !== "queued"))
    )
      ? view.activeRun
      : null;
  const statusId = useId();
  const approvalErrorId = useId();
  const activationErrorId = useId();
  const undoReasonId = useId();
  const approvalNoteId = useId();
  const analyzeNoteId = useId();
  const analyzeErrorId = useId();
  const otherThreadRunId = useId();
  const runReasonId = useId();
  const runErrorId = useId();
  const runStopFeedbackId = useId();
  const batchSizeId = useId();
  const findMoreErrorId = useId();
  const findMoreSelectId = useId();
  const [approvalState, approvalFormAction, isApprovalPending] = useActionState(
    setSourcingStrategyApprovalAction,
    idleSourcingApprovalActionState,
  );

  // PRO-467. The key is minted per submission, following the chat's send: a
  // key shared across presses would replay a finished analysis instead of
  // asking for a new one. A refusal closes the dialog that opened with the
  // press, so the footer's alert is the only thing on screen.
  const [analysisDialogOpen, setAnalysisDialogOpen] = useState(false);
  const [suggestionBusyId, setSuggestionBusyId] = useState<string | null>(null);
  const [analyzeState, analyzeFormAction, isAnalyzePending] = useActionState(
    async (previousState: SourcingAnalysisActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      const next = await analyzeSourcingStrategyAction(previousState, formData);
      if (next.status === "error") setAnalysisDialogOpen(false);
      return next;
    },
    idleSourcingAnalysisActionState,
  );

  const activationRequestKey = useRef<{ fence: string; key: string } | null>(
    null,
  );
  const [activationState, activationFormAction, isActivationPending] =
    useActionState(
      (previous: SourcingActivationActionState, formData: FormData) => {
        const fence = [
          "roleId",
          "roleLockVersion",
          "timeZone",
          "companyId",
          "roleBrainVersionId",
          "companyBrainVersionId",
          "strategyId",
          "strategyVersionId",
          "strategyLockVersion",
        ]
          .map((name) => formData.get(name))
          .join("|");
        if (activationRequestKey.current?.fence !== fence) {
          activationRequestKey.current = { fence, key: crypto.randomUUID() };
        }
        formData.set("idempotencyKey", activationRequestKey.current.key);
        return activateRoleForSourcingAction(previous, formData);
      },
      idleSourcingActivationActionState,
    );

  const [batchSize, setBatchSize] = useState<SourcingRunBatchSize>(300);
  const [requestedMatchCount, setRequestedMatchCount] =
    useState<SourcingRunRequestedMatchCount>(50);
  // What a stop reported belongs to the press that caused it, so asking for
  // the next search clears it rather than leaving it beside an unrelated run.
  const [stopNoteDismissed, setStopNoteDismissed] = useState(false);
  const [runState, runFormAction, isRunPending] = useActionState(
    (previousState: SourcingRunActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      setStopNoteDismissed(true);
      return runSourcingSearchAction(previousState, formData);
    },
    idleSourcingRunActionState,
  );
  const [stopRunState, stopRunFormAction, isStopRunPending] = useActionState(
    (previousState: SourcingRunStopActionState, formData: FormData) => {
      setStopNoteDismissed(false);
      return stopSourcingRunAction(previousState, formData);
    },
    idleSourcingRunStopActionState,
  );
  // S4 (PRO-304). The credit-cap confirmation: Run opens this instead of
  // submitting directly whenever the re-projected estimate exceeds the cap.
  const [creditCapDialogOpen, setCreditCapDialogOpen] = useState(false);
  const runButtonRef = useRef<HTMLButtonElement>(null);
  const analyzeButtonRef = useRef<HTMLButtonElement>(null);
  const reviewLinkRef = useRef<HTMLAnchorElement>(null);
  const roleActive =
    activation.status === "ready" &&
    activation.view.roleStatus === "active" &&
    activation.view.readiness === "active";
  // A Role that is Active under an inactive Company has a reason to show but
  // nothing to press; every other Role that is not Active offers Activate.
  const activateShown =
    activation.status !== "ready" || activation.view.roleStatus !== "active";
  const runProjection = view.isChecklist
    ? estimateProjectionForCount(view.latestEstimate, requestedMatchCount)
    : null;
  const runExceedsCreditCap =
    runProjection !== null &&
    runProjection.creditsMilli > sourcingRunDefaultCreditCapMilli;

  // S5a (PRO-303). Find N more -- a separate form, action state and dialog
  // from Run's own above, mirroring its match-count selector and credit-cap
  // confirmation exactly, but posting `findMoreSourcingMatchesAction` against
  // the Role's own newest completed run instead of starting a fresh one.
  const [findMoreMatchCount, setFindMoreMatchCount] =
    useState<SourcingRunRequestedMatchCount>(50);
  const [findMoreState, findMoreFormAction, isFindMorePending] = useActionState(
    (previousState: SourcingRunActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      setStopNoteDismissed(true);
      return findMoreSourcingMatchesAction(previousState, formData);
    },
    idleSourcingRunActionState,
  );
  useSourcingPollHold(
    isApprovalPending ||
      isAnalyzePending ||
      isActivationPending ||
      isRunPending ||
      isStopRunPending ||
      isFindMorePending,
  );
  const [findMoreCreditCapDialogOpen, setFindMoreCreditCapDialogOpen] =
    useState(false);
  const findMoreButtonRef = useRef<HTMLButtonElement>(null);
  const findMoreProjection = view.isChecklist
    ? estimateProjectionForCount(view.latestEstimate, findMoreMatchCount)
    : null;
  const findMoreExceedsCreditCap =
    findMoreProjection !== null &&
    findMoreProjection.creditsMilli > sourcingRunDefaultCreditCapMilli;
  const findMore = view.latestRun?.findMore ?? null;
  const canFindMore =
    view.isChecklist &&
    view.latestRun !== null &&
    view.latestRun.status === "completed" &&
    findMore !== null &&
    findMore.available;

  const approval = view.approval;
  const isApproved = approval.kind === "approved";
  const primary = primaryAction({
    activateShown,
    approved: isApproved,
    hasRun: view.latestRun !== null,
    ownRunActive,
    readOnly: archived,
    reviewCount,
  });

  // The Activate button leaves with the Role's activation; focus moves to the
  // step that is now next rather than to the page.
  const focusNextAction = useEffectEvent(() => {
    (primary === "review"
      ? reviewLinkRef.current
      : runButtonRef.current
    )?.focus();
  });
  useEffect(() => {
    if (activationState.status === "success" && !activateShown) {
      focusNextAction();
    }
  }, [activationState.status, activateShown]);

  // Approving is blocked by the Role Brain or an empty spec; undoing is
  // blocked only while a search runs, per `set_sourcing_strategy_approval`'s
  // own guard order -- neither is gated on the other's operand.
  const actionBlockedReason: SourcingControlBlockedReason | null = archived
    ? readOnlyReason
    : isApproved
      ? view.undoBlockedReason
      : view.approveBlockedReason;
  const approvalDisabled =
    isApprovalPending ||
    view.currentVersionId === null ||
    actionBlockedReason !== null;

  // Where the approval stands: who approved, that an earlier version was
  // approved, or why this one cannot be yet.
  const approvalText = (() => {
    if (approval.kind === "approved") {
      return approval.byName === null
        ? t("approval.status.approvedUnattributed", {
            date: format.dateTime(new Date(approval.at), "shortDateTime"),
          })
        : t("approval.status.approved", {
            date: format.dateTime(new Date(approval.at), "shortDateTime"),
            reviewer: approval.byName,
          });
    }
    if (approval.kind === "stale") {
      return t("approval.status.stale", {
        version: approval.approvedVersionNumber,
      });
    }
    // `unavailable` (no strategy yet) and `not_approved` both offer the same
    // Approve control, disabled for the same reasons an edit is: the Brain,
    // or a spec with nothing to approve.
    const blocked = archived ? readOnlyReason : view.approveBlockedReason;
    return blocked === null
      ? t("approval.status.notApproved")
      : blockedReasonText(t, blocked, view.isChecklist);
  })();

  // What the line says, in order: the newest run -- which a tuning edit that
  // withdraws the approval must not hide -- then the activation just made,
  // then the approval itself. The approval has a caption of its own beside
  // the button whenever the line is saying something else.
  const statusShowsApproval =
    view.latestRun === null &&
    !(isApproved && activationState.status === "success");
  const statusLine =
    view.latestRun !== null
      ? runStatusText(t, view.latestRun)
      : isApproved && activationState.status === "success"
        ? t("activation.success")
        : approvalText;

  // A second, separate note beside the button: the status line already
  // states the current approve-side reason when nothing is approved yet, so
  // this only fires when the status line is about something else (an
  // attestation or a stale one) and the button is disabled for its own reason.
  const secondaryReasonText =
    (approval.kind === "approved" || approval.kind === "stale") &&
    actionBlockedReason !== null
      ? blockedReasonText(t, actionBlockedReason, view.isChecklist)
      : null;
  const approvalDescribedBy =
    secondaryReasonText !== null
      ? undoReasonId
      : approvalDisabled && !isApproved
        ? statusShowsApproval
          ? statusId
          : approvalNoteId
        : undefined;
  const approvalVariant = isApproved
    ? ("link" as const)
    : primary === "approve"
      ? ("default" as const)
      : ("outline" as const);
  const approveLabel = view.isChecklist
    ? t("footer.approveChecklist")
    : t("approval.approve");

  const runDisabledReason = runDisabledReasonText(
    t,
    readOnlyReason,
    roleActive,
    view.runBlockedReason,
    view.isChecklist,
  );
  // Whatever says why Run and Find more wait: the other chat's search, else
  // the stated reason, else this chat's own progress in the status line.
  const runBlockedNoteId =
    otherThreadRun !== null
      ? otherThreadRunId
      : runDisabledReason !== null
        ? runReasonId
        : ownRunActive
          ? statusId
          : undefined;
  const runVariant =
    primary === "run" || primary === "runAgain"
      ? ("default" as const)
      : ("outline" as const);
  const runSelectLabel = view.isChecklist
    ? t("run.matchesToFindLabel")
    : t("run.batchSizeLabel");
  const runLabel =
    view.latestRun === null ? t("footer.runSearch") : t("run.runAgain");

  // Analyze is optional and never gates Approve: it is blocked only by what
  // the request door would refuse. A running, failed or current analysis
  // reopens its dialog instead of asking for another one; only an analysis
  // of an earlier checklist is replaced by a new one.
  const analysis = view.analysis;
  const analyzeBlockedReason = readOnlyReason ?? view.analyzeBlockedReason;
  const analyzeRunning =
    isAnalyzePending || (analysis !== null && analysis.status === "running");
  const analyzeReopens =
    !isAnalyzePending &&
    analysis !== null &&
    (analysis.status !== "ready" || analysis.isCurrent);
  const analyzeDisabled =
    isAnalyzePending || (analyzeBlockedReason !== null && !analyzeReopens);
  const dialogAnalysis: SourcingAnalysisView | null = isAnalyzePending
    ? queuedAnalysisView(view)
    : analysis;
  const analyzeCaption = analyzeRunning
    ? t("footer.analyzing")
    : analysis === null
      ? analyzeBlockedReason !== null
        ? analyzeBlockedText(t, analyzeBlockedReason)
        : t("footer.analyzeHint")
      : analysis.status === "failed"
        ? t("footer.analysisFailed")
        : !analysis.isCurrent
          ? analysis.baseVersionNumber === null
            ? t("footer.analyzeHint")
            : t("footer.analysisOutdated", {
                version: analysis.baseVersionNumber,
              })
          : analysis.appliedCount > 0
            ? t("footer.analysisApplied", {
                applied: analysis.appliedCount,
                total: analysis.suggestions.length,
              })
            : t("footer.analysisReady", { count: analysis.suggestions.length });

  const reviewHref = sourcingStepHref(view.roleId, search, "review") as Route;
  const reviewPrimaryLink =
    primary === "review" ? (
      <Link
        className={cn(buttonVariants(), touchTarget)}
        href={reviewHref}
        ref={reviewLinkRef}
      >
        {t("footer.reviewCandidates", { count: reviewCount })}
        <ArrowRightIcon aria-hidden="true" data-icon="inline-end" />
      </Link>
    ) : null;
  const viewCandidatesLink =
    primary !== "review" &&
    reviewCount === 0 &&
    view.latestRun?.status === "completed" ? (
      <Link
        className={cn(buttonVariants({ variant: "link" }), touchTarget)}
        href={reviewHref}
      >
        {t("footer.viewCandidates")}
      </Link>
    ) : null;

  return (
    <div
      className="sticky bottom-0 z-10 flex flex-col gap-3 rounded-b-xl border-t bg-card p-4"
      data-slot="sourcing-action-footer"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          aria-live="polite"
          className="min-w-0 type-body"
          id={statusId}
          role="status"
        >
          {statusLine}
        </p>
        {stoppableRun === null ? null : (
          <form action={stopRunFormAction} aria-busy={isStopRunPending}>
            <input name="roleId" type="hidden" value={view.roleId} />
            <input name="runId" type="hidden" value={stoppableRun.runId} />
            <Button
              aria-describedby={statusId}
              className={touchTarget}
              disabled={isStopRunPending}
              type="submit"
              variant="outline"
            >
              {isStopRunPending ? (
                <LoaderCircleIcon
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                  data-icon="inline-start"
                />
              ) : (
                <SquareIcon aria-hidden="true" data-icon="inline-start" />
              )}
              {isStopRunPending ? t("run.stopping") : t("run.stop")}
            </Button>
          </form>
        )}
        {reviewPrimaryLink}
        {viewCandidatesLink}
      </div>

      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <form
          action={approvalFormAction}
          aria-busy={isApprovalPending}
          {...(approvalState.status === "error"
            ? { "aria-describedby": approvalErrorId }
            : {})}
          className="flex flex-wrap items-center gap-2"
        >
          <input name="roleId" type="hidden" value={view.roleId} />
          <input name="threadId" type="hidden" value={view.threadId ?? ""} />
          <input
            name="versionId"
            type="hidden"
            value={view.currentVersionId ?? ""}
          />
          <input
            name="lockVersion"
            type="hidden"
            value={view.lockVersion ?? ""}
          />
          <input
            name="approved"
            type="hidden"
            value={isApproved ? "false" : "true"}
          />
          <Button
            {...(approvalDescribedBy === undefined
              ? {}
              : { "aria-describedby": approvalDescribedBy })}
            className={touchTarget}
            disabled={approvalDisabled}
            type="submit"
            variant={approvalVariant}
          >
            {isApproved ? (
              <Undo2Icon aria-hidden="true" data-icon="inline-start" />
            ) : (
              <CheckIcon aria-hidden="true" data-icon="inline-start" />
            )}
            {isApproved ? t("approval.undo") : approveLabel}
          </Button>
          {statusShowsApproval ? null : (
            <p
              className="type-caption text-muted-foreground"
              id={approvalNoteId}
            >
              {approvalText}
            </p>
          )}
          {secondaryReasonText === null ? null : (
            <p className="type-caption text-muted-foreground" id={undoReasonId}>
              {secondaryReasonText}
            </p>
          )}
        </form>

        <form
          action={analyzeFormAction}
          aria-busy={isAnalyzePending}
          {...(analyzeState.status === "error"
            ? { "aria-describedby": analyzeErrorId }
            : {})}
          className="flex flex-wrap items-center gap-2"
        >
          <input name="roleId" type="hidden" value={view.roleId} />
          <input name="threadId" type="hidden" value={view.threadId ?? ""} />
          <Button
            aria-describedby={analyzeNoteId}
            className={touchTarget}
            disabled={analyzeDisabled}
            ref={analyzeButtonRef}
            onClick={(event) => {
              setAnalysisDialogOpen(true);
              if (analyzeReopens) event.preventDefault();
            }}
            type="submit"
            variant="outline"
          >
            {analyzeRunning ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
                data-icon="inline-start"
              />
            ) : (
              <SparklesIcon aria-hidden="true" data-icon="inline-start" />
            )}
            {t("footer.analyze")}
          </Button>
          <p
            aria-live="polite"
            className="type-caption text-muted-foreground"
            id={analyzeNoteId}
          >
            {analyzeCaption}
          </p>
        </form>
      </div>

      {roleActive ? null : (
        <SourcingActivationRow
          activateShown={activateShown}
          activation={activation}
          formAction={activationFormAction}
          otherApprovedThread={view.otherApprovedThread}
          pending={isActivationPending}
          primary={primary}
        />
      )}

      <form
        action={runFormAction}
        aria-busy={isRunPending}
        className="flex flex-col gap-2"
      >
        <input name="roleId" type="hidden" value={view.roleId} />
        <input name="threadId" type="hidden" value={view.threadId ?? ""} />
        {view.isChecklist ? (
          <input
            name="requestedMatchCount"
            type="hidden"
            value={requestedMatchCount}
          />
        ) : (
          <input name="batchSize" type="hidden" value={batchSize} />
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={batchSizeId}>{runSelectLabel}</Label>
            {view.isChecklist ? (
              <Select
                disabled={isRunPending || view.runActive}
                onValueChange={(value) =>
                  setRequestedMatchCount(
                    Number(value) as SourcingRunRequestedMatchCount,
                  )
                }
                value={String(requestedMatchCount)}
              >
                <SelectTrigger
                  {...(runBlockedNoteId === undefined
                    ? {}
                    : { "aria-describedby": runBlockedNoteId })}
                  className={touchTarget}
                  id={batchSizeId}
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sourcingRunRequestedMatchCounts.map((count) => (
                    <SelectItem key={count} value={String(count)}>
                      {count}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Select
                disabled={isRunPending || view.runActive}
                onValueChange={(value) =>
                  setBatchSize(Number(value) as SourcingRunBatchSize)
                }
                value={String(batchSize)}
              >
                <SelectTrigger
                  {...(runBlockedNoteId === undefined
                    ? {}
                    : { "aria-describedby": runBlockedNoteId })}
                  className={touchTarget}
                  id={batchSizeId}
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sourcingRunBatchSizes.map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <Button
            {...(runBlockedNoteId === undefined
              ? {}
              : { "aria-describedby": runBlockedNoteId })}
            className={touchTarget}
            disabled={
              isRunPending ||
              view.runActive ||
              archived ||
              !roleActive ||
              view.runBlockedReason !== null
            }
            onClick={(event) => {
              // S4 (PRO-304). The projection this click checks is the same
              // one just rendered below; opening the dialog instead of
              // submitting keeps the acknowledgement an explicit,
              // reviewable confirmation rather than a silent retry.
              if (runExceedsCreditCap) {
                event.preventDefault();
                setCreditCapDialogOpen(true);
              }
            }}
            ref={runButtonRef}
            type="submit"
            variant={runVariant}
          >
            <PlayIcon aria-hidden="true" data-icon="inline-start" />
            {runLabel}
          </Button>
        </div>
        {view.isChecklist && view.latestEstimate !== null ? (
          <p className="type-caption text-muted-foreground">
            {runEstimateText(t, view.latestEstimate, runProjection)}
          </p>
        ) : null}
        {view.isChecklist &&
        view.latestEstimate !== null &&
        view.latestEstimate.companyFacts.needed > 0 &&
        view.latestEstimate.companyFacts.unfetched > 0 ? (
          <p className="type-caption text-muted-foreground">
            {t("run.estimate.companyCoveragePartial", {
              fetched:
                view.latestEstimate.companyFacts.cached +
                view.latestEstimate.companyFacts.fetched,
              needed: view.latestEstimate.companyFacts.needed,
            })}
          </p>
        ) : null}
        {runDisabledReason === null ? null : (
          <p className="type-caption text-muted-foreground" id={runReasonId}>
            {runDisabledReason}
          </p>
        )}
        {otherThreadRun === null ? null : (
          <OtherThreadRunNote
            id={otherThreadRunId}
            roleId={view.roleId}
            run={otherThreadRun}
          />
        )}
      </form>

      {/* S5a (PRO-303). Find N more: offered once the Role's newest checklist
          run has completed and its own findMore hint says it is actually
          available, and absent otherwise, following the Run form's own
          selector-plus-button-plus-dialog shape exactly. */}
      {canFindMore ? (
        <form action={findMoreFormAction} aria-busy={isFindMorePending}>
          <input name="roleId" type="hidden" value={view.roleId} />
          <input name="threadId" type="hidden" value={view.threadId ?? ""} />
          <input
            name="requestedMatchCount"
            type="hidden"
            value={findMoreMatchCount}
          />
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={findMoreSelectId}>
                {t("run.findMore.matchesToFindLabel")}
              </Label>
              <Select
                disabled={isFindMorePending || view.runActive}
                onValueChange={(value) =>
                  setFindMoreMatchCount(
                    Number(value) as SourcingRunRequestedMatchCount,
                  )
                }
                value={String(findMoreMatchCount)}
              >
                <SelectTrigger
                  {...(runBlockedNoteId === undefined
                    ? {}
                    : { "aria-describedby": runBlockedNoteId })}
                  className={touchTarget}
                  id={findMoreSelectId}
                  size="sm"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {sourcingRunRequestedMatchCounts.map((count) => (
                    <SelectItem key={count} value={String(count)}>
                      {count}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              {...(runBlockedNoteId === undefined
                ? {}
                : { "aria-describedby": runBlockedNoteId })}
              className={touchTarget}
              disabled={isFindMorePending || view.runActive || archived}
              onClick={(event) => {
                if (findMoreExceedsCreditCap) {
                  event.preventDefault();
                  setFindMoreCreditCapDialogOpen(true);
                }
              }}
              ref={findMoreButtonRef}
              type="submit"
              variant="outline"
            >
              <PlayIcon aria-hidden="true" data-icon="inline-start" />
              {t("run.findMore.action")}
            </Button>
          </div>
        </form>
      ) : null}

      <ApprovalFeedback id={approvalErrorId} state={approvalState} t={t} />
      <AnalysisFeedback id={analyzeErrorId} state={analyzeState} t={t} />
      <ActivationFeedback
        id={activationErrorId}
        state={activationState}
        t={t}
      />
      <RunRequestFeedback id={runErrorId} state={runState} t={t} />
      <RunStopFeedback
        id={runStopFeedbackId}
        state={
          stopNoteDismissed ? idleSourcingRunStopActionState : stopRunState
        }
        t={t}
      />
      <RunRequestFeedback id={findMoreErrorId} state={findMoreState} t={t} />

      {view.threadId === null || dialogAnalysis === null ? null : (
        <SourcingAnalysisDialog
          analysis={dialogAnalysis}
          analyzeAction={analyzeFormAction}
          analyzePending={isAnalyzePending}
          busyId={suggestionBusyId}
          finalFocus={analyzeButtonRef}
          onBusy={setSuggestionBusyId}
          onOpenChange={setAnalysisDialogOpen}
          open={analysisDialogOpen}
          roleId={view.roleId}
          roleTitle={roleTitle}
          threadId={view.threadId}
        />
      )}

      <Dialog
        onOpenChange={setFindMoreCreditCapDialogOpen}
        open={findMoreCreditCapDialogOpen}
      >
        <DialogContent
          closeDisabled={isFindMorePending}
          closeLabel={t("run.creditCapDialog.cancel")}
          finalFocus={findMoreButtonRef}
        >
          <DialogHeader>
            <DialogTitle>{t("run.creditCapDialog.title")}</DialogTitle>
            <DialogDescription>
              {findMoreProjection === null
                ? null
                : t("run.creditCapDialog.description", {
                    cap: Math.round(sourcingRunDefaultCreditCapMilli / 1000),
                    credits: Math.round(findMoreProjection.creditsMilli / 1000),
                    matches: findMoreProjection.requestedMatchCount,
                  })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose
              render={
                <Button
                  disabled={isFindMorePending}
                  type="button"
                  variant="outline"
                />
              }
            >
              {t("run.creditCapDialog.cancel")}
            </DialogClose>
            <form
              action={(formData) => {
                setFindMoreCreditCapDialogOpen(false);
                findMoreFormAction(formData);
              }}
              className="contents"
            >
              <input name="roleId" type="hidden" value={view.roleId} />
              <input
                name="threadId"
                type="hidden"
                value={view.threadId ?? ""}
              />
              <input
                name="requestedMatchCount"
                type="hidden"
                value={findMoreMatchCount}
              />
              <input name="acknowledgeCreditCap" type="hidden" value="1" />
              <Button disabled={isFindMorePending} type="submit">
                {isFindMorePending
                  ? t("run.creditCapDialog.confirmPending")
                  : t("run.creditCapDialog.confirm")}
              </Button>
            </form>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog onOpenChange={setCreditCapDialogOpen} open={creditCapDialogOpen}>
        <DialogContent
          closeDisabled={isRunPending}
          closeLabel={t("run.creditCapDialog.cancel")}
          finalFocus={runButtonRef}
        >
          <DialogHeader>
            <DialogTitle>{t("run.creditCapDialog.title")}</DialogTitle>
            <DialogDescription>
              {runProjection === null
                ? null
                : t("run.creditCapDialog.description", {
                    cap: Math.round(sourcingRunDefaultCreditCapMilli / 1000),
                    credits: Math.round(runProjection.creditsMilli / 1000),
                    matches: runProjection.requestedMatchCount,
                  })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose
              render={
                <Button
                  disabled={isRunPending}
                  type="button"
                  variant="outline"
                />
              }
            >
              {t("run.creditCapDialog.cancel")}
            </DialogClose>
            {/*
              A separate form, mirroring `RetickReviewDialog`'s own footer:
              this dialog is rendered outside the card's `<form>` through a
              portal, so it cannot submit that form by containment and posts
              an identical copy of its hidden fields plus the acknowledgement
              instead.
            */}
            <form
              action={(formData) => {
                setCreditCapDialogOpen(false);
                runFormAction(formData);
              }}
              className="contents"
            >
              <input name="roleId" type="hidden" value={view.roleId} />
              <input
                name="threadId"
                type="hidden"
                value={view.threadId ?? ""}
              />
              {view.isChecklist ? (
                <input
                  name="requestedMatchCount"
                  type="hidden"
                  value={requestedMatchCount}
                />
              ) : (
                <input name="batchSize" type="hidden" value={batchSize} />
              )}
              <input name="acknowledgeCreditCap" type="hidden" value="1" />
              <Button disabled={isRunPending} type="submit">
                {isRunPending
                  ? t("run.creditCapDialog.confirmPending")
                  : t("run.creditCapDialog.confirm")}
              </Button>
            </form>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
