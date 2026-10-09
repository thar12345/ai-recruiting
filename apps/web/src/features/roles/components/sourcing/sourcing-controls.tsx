"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  CheckIcon,
  CircleAlertIcon,
  PlayIcon,
  PowerIcon,
  Undo2Icon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";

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
  findMoreSourcingMatchesAction,
  runSourcingSearchAction,
  setSourcingStrategyApprovalAction,
} from "@/features/roles/sourcing-actions";
import {
  idleSourcingActivationActionState,
  idleSourcingApprovalActionState,
  idleSourcingRunActionState,
  type SourcingApprovalActionState,
  type SourcingActivationActionState,
  type SourcingRunActionState,
} from "@/features/roles/sourcing-action-state";
import type {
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

const pollIntervalMilliseconds = 2_000;
const maximumPollTicks = 90;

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
): string {
  switch (reason) {
    case "archived":
      return t("approval.blocked.archived");
    case "thread_archived":
      return t("approval.blocked.threadArchived");
    case "other_thread_run_active":
      // The Run card names the chat with a link; where only a line of text
      // fits, it says which kind of search blocks without naming it.
      return t("run.blocked.otherThreadPlain");
    case "brain_not_approved":
      return t("approval.blocked.brainNotApproved");
    case "empty_strategy":
      return t("approval.blocked.emptyStrategy");
    case "not_approved":
      return t("run.notApproved");
    case "run_active":
      return t("approval.blocked.runActive");
  }
}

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
 * The outcome of approving or withdrawing, in its own component with two
 * literal returns -- following `ClientReviewFeedback` -- so neither branch's
 * fixed `aria-live`/`role` sits inside a conditional expression a reviewer
 * (or the copy-policy lint rule, which treats any nested conditional in a
 * JSX subtree as a place user copy could hide) would have to read twice.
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
  if (state.status === "idle") return null;
  if (state.status === "success") {
    return (
      <div className="px-4 pb-4">
        <Alert aria-live="polite" id={id} role="status" variant="success">
          <CheckCircle2Icon aria-hidden="true" />
          <AlertDescription>
            {state.approved
              ? t("approval.feedback.approved")
              : t("approval.feedback.withdrawn")}
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  return (
    <div className="px-4 pb-4">
      <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("approval.feedback.refusedTitle")}</AlertTitle>
        <AlertDescription>
          {t(`approval.feedback.${approvalErrorKeys[state.code]}`)}
        </AlertDescription>
      </Alert>
    </div>
  );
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
 * The outcome of requesting a run, mirroring `ApprovalFeedback`. `queued`
 * confirms the request only -- the status line below, not this alert, is
 * what later reports queued, running or settled once the route revalidates.
 */
function RunRequestFeedback({
  id,
  state,
  t,
}: Readonly<{ id: string; state: SourcingRunActionState; t: Translate }>) {
  if (state.status === "idle") return null;
  if (state.status === "queued") {
    return (
      <div className="px-4 pb-4">
        <Alert aria-live="polite" id={id} role="status" variant="success">
          <CheckCircle2Icon aria-hidden="true" />
          <AlertDescription>{t("run.queuedFeedback")}</AlertDescription>
        </Alert>
      </div>
    );
  }
  return (
    <div className="px-4 pb-4">
      <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>
          {t(`run.error.${runErrorKeys[state.code]}`)}
        </AlertDescription>
      </Alert>
    </div>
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
 * The Run card's own status line: what the newest run is doing or found,
 * independent of the request-feedback alert above. Returns `null` when there
 * has never been a run for this Role, so the caller falls back to the
 * blocked-or-ready reason instead.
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

const findMoreUnavailableKeys = {
  no_cursor: "noCursor",
  not_approved: "notApproved",
  not_completed: "notCompleted",
  pool_changed_possible: "poolChangedPossible",
  pool_exhausted: "poolExhausted",
} as const;

/** S5a (PRO-303). Why Find N more is not offered on the newest completed
 * checklist run -- `none` (available) never reaches this. */
function findMoreUnavailableText(
  t: Translate,
  reason: Exclude<SourcingRunSummaryView["findMore"]["reason"], "none">,
): string {
  return t(`run.findMore.unavailable.${findMoreUnavailableKeys[reason]}`);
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

function ActivationFeedback({
  id,
  state,
  t,
}: Readonly<{
  id: string;
  state: SourcingActivationActionState;
  t: Translate;
}>) {
  if (state.status === "idle") return null;
  if (state.status === "success") {
    return (
      <div className="px-4 pb-4">
        <Alert aria-live="polite" id={id} role="status" variant="success">
          <AlertDescription>{t("activation.success")}</AlertDescription>
        </Alert>
      </div>
    );
  }
  return (
    <div className="px-4 pb-4">
      <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
        <AlertDescription>
          {t(`activation.error.${activationErrorKeys[state.code]}`)}
        </AlertDescription>
      </Alert>
    </div>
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

function SourcingActivationControl({
  activation,
  otherApprovedThread,
}: Readonly<{
  activation: SourcingActivationData;
  otherApprovedThread: SourcingWorkspaceView["otherApprovedThread"];
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const reasonId = useId();
  const otherThreadId = useId();
  const feedbackId = useId();
  const timeZoneId = useId();
  const timeZoneDescriptionId = useId();
  const requestKey = useRef<{ fence: string; key: string } | null>(null);
  const [state, formAction, pending] = useActionState(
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
      if (requestKey.current?.fence !== fence) {
        requestKey.current = { fence, key: crypto.randomUUID() };
      }
      formData.set("idempotencyKey", requestKey.current.key);
      return activateRoleForSourcingAction(previous, formData);
    },
    idleSourcingActivationActionState,
  );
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
  const reason =
    view === null
      ? t("activation.unavailable")
      : t(`activation.reason.${activationReasonKeys[view.readiness]}`);
  return (
    <>
      <form action={formAction} aria-busy={pending}>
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
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="type-card-title">{t("activation.title")}</h2>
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
            {view?.roleStatus === "active" && view.timeZone ? (
              <p className="type-caption text-muted-foreground">
                {t("activation.timeZone", { timeZone: view.timeZone })}
              </p>
            ) : null}
          </div>
          {view?.roleStatus === "active" ? null : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
              {view?.roleStatus === "draft" ? (
                <RoleTimeZoneField
                  describedById={timeZoneDescriptionId}
                  disabled={pending}
                  id={timeZoneId}
                  value={timeZone}
                  onValueChange={setChosenTimeZone}
                />
              ) : null}
              <Button
                aria-describedby={reasonId}
                className="sm:mt-6"
                disabled={!canActivate || pending}
                type="submit"
              >
                <PowerIcon aria-hidden="true" data-icon="inline-start" />
                {pending ? t("activation.pending") : t("activation.activate")}
              </Button>
            </div>
          )}
        </div>
      </form>
      <ActivationFeedback id={feedbackId} state={state} t={t} />
      <Separator />
    </>
  );
}

/**
 * The Run row's caption when no run has ever been requested: the same
 * blocked reason the button itself is disabled for, or a non-breaking space
 * so the row keeps its height when Run is simply ready to press.
 */
function runReadyLineText(
  t: Translate,
  readOnlyReason: "archived" | "thread_archived" | null,
  runBlockedReason: SourcingRunBlockedReason | null,
): string {
  // Another chat's search is named by its own line below, with a link.
  if (
    readOnlyReason === null &&
    runBlockedReason === "other_thread_run_active"
  ) {
    return " ";
  }
  const reason: SourcingControlBlockedReason | null =
    readOnlyReason ?? runBlockedReason;
  return reason === null ? " " : blockedReasonText(t, reason);
}

/**
 * S4 (PRO-304). Re-projects the Run card's own estimate for whatever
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

/**
 * Approve the current strategy version, or undo an existing approval -- one
 * form, one button whose label and hidden `approved` field invert depending
 * on `view.approval`. A second form below requests one bounded sourcing
 * search: it posts identifiers and the chosen batch size only, is disabled
 * for the same reasons `request_sourcing_run` itself would refuse, and polls
 * the route while `view.runActive` is true so a queued or running search
 * settles without a manual reload.
 *
 * S4 (PRO-304). Before submitting, Run re-projects the current estimate for
 * the selected "Matches to find" count; when that projection exceeds the
 * fixed credit cap, it opens a confirmation dialog instead of submitting
 * directly. The dialog's own form duplicates the card's hidden fields plus an
 * `acknowledgeCreditCap` flag the server itself requires whenever its own
 * re-projection agrees the cap would be exceeded -- the cap stays at 250
 * credits regardless of what the CPL confirms.
 */
export function SourcingControls({
  activation,
  archived: roleArchived,
  view,
}: Readonly<{
  activation: SourcingActivationData;
  archived: boolean;
  view: SourcingWorkspaceView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const format = useFormatter();
  const router = useRouter();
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
  const otherThreadRunId = useId();
  const feedbackId = useId();
  const approveReasonId = useId();
  const undoReasonId = useId();
  const runReasonId = useId();
  const runFeedbackId = useId();
  const batchSizeId = useId();
  const findMoreFeedbackId = useId();
  const findMoreSelectId = useId();
  const [state, formAction, isPending] = useActionState(
    setSourcingStrategyApprovalAction,
    idleSourcingApprovalActionState,
  );

  const [batchSize, setBatchSize] = useState<SourcingRunBatchSize>(300);
  const [requestedMatchCount, setRequestedMatchCount] =
    useState<SourcingRunRequestedMatchCount>(50);
  const [runState, runFormAction, isRunPending] = useActionState(
    (previousState: SourcingRunActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return runSourcingSearchAction(previousState, formData);
    },
    idleSourcingRunActionState,
  );
  // S4 (PRO-304). The credit-cap confirmation: Run opens this instead of
  // submitting directly whenever the re-projected estimate exceeds the cap.
  const [creditCapDialogOpen, setCreditCapDialogOpen] = useState(false);
  const runButtonRef = useRef<HTMLButtonElement>(null);
  const roleActive =
    activation.status === "ready" &&
    activation.view.roleStatus === "active" &&
    activation.view.readiness === "active";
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
      return findMoreSourcingMatchesAction(previousState, formData);
    },
    idleSourcingRunActionState,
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

  // The request action refreshes the route once it queues the run, but the
  // worker settles it later. Keep polling while it is active and the tab is
  // visible, mirroring `sourcing-chat.tsx`'s turn poller; a bounded tick
  // count stops a forgotten tab from polling forever.
  useEffect(() => {
    if (!view.runActive) return;

    let ticks = 0;
    const refreshIfVisible = () => {
      ticks += 1;
      if (ticks > maximumPollTicks) return;
      if (document.visibilityState === "visible") router.refresh();
    };
    const timer = setInterval(refreshIfVisible, pollIntervalMilliseconds);
    document.addEventListener("visibilitychange", refreshIfVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [view.runActive, router]);

  const approval = view.approval;
  const isApproved = approval.kind === "approved";

  // Approving is blocked by the Role Brain or an empty spec; undoing is
  // blocked only while a search runs, per `set_sourcing_strategy_approval`'s
  // own guard order -- neither is gated on the other's operand.
  const actionBlockedReason: SourcingControlBlockedReason | null = archived
    ? readOnlyReason
    : isApproved
      ? view.undoBlockedReason
      : view.approveBlockedReason;
  const disabled =
    isPending || view.currentVersionId === null || actionBlockedReason !== null;
  const reasonId = isApproved ? undoReasonId : approveReasonId;

  const statusLine = (() => {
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
      : blockedReasonText(t, blocked);
  })();

  // A second, separate note beneath the button: the status line above already
  // states the current approve-side reason when nothing is approved yet, so
  // this only fires when the status line is about something else (an
  // attestation or a stale one) and the button is disabled for its own reason.
  const secondaryReasonText =
    (approval.kind === "approved" || approval.kind === "stale") &&
    actionBlockedReason !== null
      ? blockedReasonText(t, actionBlockedReason)
      : null;

  return (
    <Card className="gap-0 py-0">
      <form
        action={formAction}
        aria-busy={isPending}
        aria-describedby={feedbackId}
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

        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="type-card-title">{t("approval.title")}</h2>
            <p className="type-caption text-muted-foreground">{statusLine}</p>
          </div>
          <Button
            {...(secondaryReasonText === null
              ? {}
              : { "aria-describedby": reasonId })}
            disabled={disabled}
            type="submit"
          >
            {isApproved ? (
              <Undo2Icon aria-hidden="true" data-icon="inline-start" />
            ) : (
              <CheckIcon aria-hidden="true" data-icon="inline-start" />
            )}
            {isApproved ? t("approval.undo") : t("approval.approve")}
          </Button>
        </div>
      </form>

      {secondaryReasonText === null ? null : (
        <p
          className="px-4 pb-3 type-caption text-muted-foreground"
          id={reasonId}
        >
          {secondaryReasonText}
        </p>
      )}

      <ApprovalFeedback id={feedbackId} state={state} t={t} />

      <Separator />

      <SourcingActivationControl
        activation={activation}
        otherApprovedThread={view.otherApprovedThread}
      />

      <form action={runFormAction} aria-busy={isRunPending}>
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

        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="type-card-title">{t("run.title")}</h2>
            <p className="type-caption text-muted-foreground" id={runReasonId}>
              {!roleActive
                ? t("run.roleInactive")
                : view.latestRun === null
                  ? runReadyLineText(t, readOnlyReason, view.runBlockedReason)
                  : runStatusText(t, view.latestRun)}
            </p>
            {otherThreadRun === null ? null : (
              <OtherThreadRunNote
                id={otherThreadRunId}
                roleId={view.roleId}
                run={otherThreadRun}
              />
            )}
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
          </div>
          <div className="flex items-center gap-2">
            {view.isChecklist ? (
              <>
                <label className="sr-only" htmlFor={batchSizeId}>
                  {t("run.matchesToFindLabel")}
                </label>
                <Select
                  disabled={isRunPending || view.runActive}
                  onValueChange={(value) =>
                    setRequestedMatchCount(
                      Number(value) as SourcingRunRequestedMatchCount,
                    )
                  }
                  value={String(requestedMatchCount)}
                >
                  <SelectTrigger id={batchSizeId} size="sm">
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
              </>
            ) : (
              <>
                <label className="sr-only" htmlFor={batchSizeId}>
                  {t("run.batchSizeLabel")}
                </label>
                <Select
                  disabled={isRunPending || view.runActive}
                  onValueChange={(value) =>
                    setBatchSize(Number(value) as SourcingRunBatchSize)
                  }
                  value={String(batchSize)}
                >
                  <SelectTrigger id={batchSizeId} size="sm">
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
              </>
            )}
            <Button
              aria-describedby={
                otherThreadRun === null ? runReasonId : otherThreadRunId
              }
              disabled={
                isRunPending ||
                view.runActive ||
                archived ||
                !roleActive ||
                view.runBlockedReason !== null
              }
              onClick={(event) => {
                // S4 (PRO-304). The projection this click checks is the same
                // one just rendered above; opening the dialog instead of
                // submitting keeps the acknowledgement an explicit,
                // reviewable confirmation rather than a silent retry.
                if (runExceedsCreditCap) {
                  event.preventDefault();
                  setCreditCapDialogOpen(true);
                }
              }}
              ref={runButtonRef}
              type="submit"
            >
              <PlayIcon aria-hidden="true" data-icon="inline-start" />
              {view.latestRun === null ? t("run.run") : t("run.runAgain")}
            </Button>
          </div>
        </div>
      </form>

      <RunRequestFeedback id={runFeedbackId} state={runState} t={t} />

      {/* S5a (PRO-303). Find N more: shown once the Role's newest checklist
          run has completed, offering the selector and button only when its
          own findMore hint says it is actually available and otherwise
          naming why not (pool changed, pool exhausted, or approve first),
          following the Run form's own selector-plus-button-plus-dialog shape
          exactly. */}
      {view.isChecklist &&
      view.latestRun !== null &&
      view.latestRun.status === "completed" &&
      findMore !== null ? (
        <>
          <Separator />
          <form action={findMoreFormAction} aria-busy={isFindMorePending}>
            <input name="roleId" type="hidden" value={view.roleId} />
            <input name="threadId" type="hidden" value={view.threadId ?? ""} />
            <input
              name="requestedMatchCount"
              type="hidden"
              value={findMoreMatchCount}
            />
            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h2 className="type-card-title">{t("run.findMore.title")}</h2>
                <p className="type-caption text-muted-foreground">
                  {canFindMore || findMore.reason === "none"
                    ? " "
                    : findMoreUnavailableText(t, findMore.reason)}
                </p>
                {otherThreadRun === null ? null : (
                  <OtherThreadRunNote
                    id={`${otherThreadRunId}-find-more`}
                    roleId={view.roleId}
                    run={otherThreadRun}
                  />
                )}
              </div>
              {canFindMore ? (
                <div className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={findMoreSelectId}>
                    {t("run.findMore.matchesToFindLabel")}
                  </label>
                  <Select
                    disabled={isFindMorePending || view.runActive}
                    onValueChange={(value) =>
                      setFindMoreMatchCount(
                        Number(value) as SourcingRunRequestedMatchCount,
                      )
                    }
                    value={String(findMoreMatchCount)}
                  >
                    <SelectTrigger id={findMoreSelectId} size="sm">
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
                  <Button
                    disabled={isFindMorePending || view.runActive || archived}
                    onClick={(event) => {
                      if (findMoreExceedsCreditCap) {
                        event.preventDefault();
                        setFindMoreCreditCapDialogOpen(true);
                      }
                    }}
                    ref={findMoreButtonRef}
                    type="submit"
                  >
                    <PlayIcon aria-hidden="true" data-icon="inline-start" />
                    {t("run.findMore.action")}
                  </Button>
                </div>
              ) : null}
            </div>
          </form>
          <RunRequestFeedback
            id={findMoreFeedbackId}
            state={findMoreState}
            t={t}
          />
        </>
      ) : null}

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
    </Card>
  );
}
