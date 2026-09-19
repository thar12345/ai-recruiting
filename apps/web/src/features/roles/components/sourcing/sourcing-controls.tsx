"use client";

import { useActionState, useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  CheckIcon,
  CircleAlertIcon,
  PlayIcon,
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
  type SourcingRunBatchSize,
} from "@provena/contracts";

import {
  runSourcingSearchAction,
  setSourcingStrategyApprovalAction,
} from "@/features/roles/sourcing-actions";
import {
  idleSourcingApprovalActionState,
  idleSourcingRunActionState,
  type SourcingApprovalActionState,
  type SourcingRunActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingApprovalBlockedReason,
  SourcingRunBlockedReason,
  SourcingRunSummaryView,
  SourcingUndoBlockedReason,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";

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
  sourcing_run_spec_invalid: "sourcingRunSpecInvalid",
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

/**
 * The Run card's own status line: what the newest run is doing or found,
 * independent of the request-feedback alert above. Returns `null` when there
 * has never been a run for this Role, so the caller falls back to the
 * blocked-or-ready reason instead.
 */
function runStatusText(t: Translate, run: SourcingRunSummaryView): string {
  switch (run.status) {
    case "queued":
      return t("run.queued");
    case "running":
    case "evaluating":
    case "partially_completed":
      return t("run.running");
    case "completed":
      return t("run.completed", {
        netNewCount: run.netNewCount,
        returnedCount: run.returnedCount,
      });
    case "failed":
      return runFailureText(t, run.failureCode);
    case "cancelled":
      return t("run.cancelled");
  }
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
  archived,
  view,
}: Readonly<{ archived: boolean; view: SourcingWorkspaceView }>) {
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
  const [runState, runFormAction, isRunPending] = useActionState(
    (previousState: SourcingRunActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return runSourcingSearchAction(previousState, formData);
    },
    idleSourcingRunActionState,
  );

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

      <form action={runFormAction} aria-busy={isRunPending}>
        <input name="roleId" type="hidden" value={view.roleId} />
        <input name="batchSize" type="hidden" value={batchSize} />

        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="type-card-title">{t("run.title")}</h2>
            <p className="type-caption text-muted-foreground" id={runReasonId}>
              {view.latestRun === null
                ? runReadyLineText(t, archived, view.runBlockedReason)
                : runStatusText(t, view.latestRun)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor={batchSizeId}>
              {t("run.batchSizeLabel")}
            </label>
            <Select
              disabled={isRunPending || view.runActive}
              name="batchSizePicker"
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
            <Button
              aria-describedby={runReasonId}
              disabled={
                isRunPending ||
                view.runActive ||
                archived ||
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
