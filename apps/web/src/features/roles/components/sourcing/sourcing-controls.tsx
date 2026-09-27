"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";

import {
  sourcingRunBatchSizes,
  sourcingRunRequestedMatchCounts,
  type SourcingRunBatchSize,
  type SourcingRunRequestedMatchCount,
} from "@provena/contracts";

import {
  activateRoleForSourcingAction,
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
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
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
 * The Run card's own status line: what the newest run is doing or found,
 * independent of the request-feedback alert above. Returns `null` when there
 * has never been a run for this Role, so the caller falls back to the
 * blocked-or-ready reason instead.
 *
 * S2 (PRO-301): a paged (checklist scan) run -- `requestedMatchCount` is
 * non-null -- reports scan progress and, once settled, its stop reason and
 * credit spend (or "unknown" when the provider never reported a cost)
 * instead of the legacy single-request copy.
 */
function runStatusText(t: Translate, run: SourcingRunSummaryView): string {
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
      return t("run.scoring");
    case "completed":
      if (!isPaged) {
        return t("run.completed", {
          netNewCount: run.netNewCount,
          returnedCount: run.returnedCount,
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

function SourcingActivationControl({
  activation,
}: Readonly<{ activation: SourcingActivationData }>) {
  const t = useTranslations("Product.Role.sourcing");
  const reasonId = useId();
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
  archived: boolean,
  runBlockedReason: SourcingRunBlockedReason | null,
): string {
  const reason: SourcingControlBlockedReason | null = archived
    ? "archived"
    : runBlockedReason;
  return reason === null ? " " : blockedReasonText(t, reason);
}

/**
 * Approve the current strategy version, or undo an existing approval -- one
 * form, one button whose label and hidden `approved` field invert depending
 * on `view.approval`. A second form below requests one bounded sourcing
 * search: it posts identifiers and the chosen batch size only, is disabled
 * for the same reasons `request_sourcing_run` itself would refuse, and polls
 * the route while `view.runActive` is true so a queued or running search
 * settles without a manual reload.
 */
export function SourcingControls({
  activation,
  archived,
  view,
}: Readonly<{
  activation: SourcingActivationData;
  archived: boolean;
  view: SourcingWorkspaceView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const format = useFormatter();
  const router = useRouter();
  const feedbackId = useId();
  const approveReasonId = useId();
  const undoReasonId = useId();
  const runReasonId = useId();
  const runFeedbackId = useId();
  const batchSizeId = useId();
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
  const roleActive =
    activation.status === "ready" &&
    activation.view.roleStatus === "active" &&
    activation.view.readiness === "active";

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
    ? "archived"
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
    const blocked = archived ? "archived" : view.approveBlockedReason;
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

      <SourcingActivationControl activation={activation} />

      <form action={runFormAction} aria-busy={isRunPending}>
        <input name="roleId" type="hidden" value={view.roleId} />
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
                  ? runReadyLineText(t, archived, view.runBlockedReason)
                  : runStatusText(t, view.latestRun)}
            </p>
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
              aria-describedby={runReasonId}
              disabled={
                isRunPending ||
                view.runActive ||
                archived ||
                !roleActive ||
                view.runBlockedReason !== null
              }
              type="submit"
            >
              <PlayIcon aria-hidden="true" data-icon="inline-start" />
              {view.latestRun === null ? t("run.run") : t("run.runAgain")}
            </Button>
          </div>
        </div>
      </form>

      <RunRequestFeedback id={runFeedbackId} state={runState} t={t} />
    </Card>
  );
}
