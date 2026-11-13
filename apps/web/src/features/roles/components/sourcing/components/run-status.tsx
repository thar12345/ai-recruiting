"use client";

import { useActionState } from "react";
import { useTranslations } from "next-intl";
import {
  CheckIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
  SquareIcon,
} from "lucide-react";

import {
  sourcingRunDefaultCostCapMicroUsd,
  type SourcingChatRunStatusCode,
} from "@provena/contracts";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  idleSourcingRescoreActionState,
  idleSourcingRunActionState,
  idleSourcingRunStopActionState,
  type SourcingRescoreActionState,
  type SourcingRunActionErrorCode,
  type SourcingRunActionState,
  type SourcingRunStopActionErrorCode,
  type SourcingRunStopActionState,
} from "@/features/roles/sourcing-action-state";
import {
  findMoreSourcingMatchesAction,
  requestSourcingRunRescoreAction,
  runSourcingSearchAction,
  stopSourcingRunAction,
} from "@/features/roles/sourcing-actions";
import type {
  SourcingRunStatusStepView,
  SourcingRunStatusView,
} from "@/features/roles/sourcing-view-model";

import {
  useSourcingLiveRunCost,
  useSourcingPollHold,
} from "../sourcing-status-poller";

type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

const microUsdPerDollar = 1_000_000;
const defaultCostCap = sourcingRunDefaultCostCapMicroUsd / microUsdPerDollar;

const findMoreRefusals: ReadonlySet<SourcingRunActionErrorCode> = new Set([
  "conflict",
  "continuation-unavailable",
  "plan-exhausted",
  "plan-missing",
  "strategy-not-approved",
]);

const runErrorKeys = {
  conflict: "components.runStatus.errors.run.conflict",
  "continuation-unavailable":
    "components.runStatus.errors.run.continuationUnavailable",
  "invalid-request": "components.runStatus.errors.run.invalidRequest",
  "not-found": "components.runStatus.errors.run.notFound",
  "plan-exhausted": "components.runStatus.errors.run.planExhausted",
  "plan-missing": "components.runStatus.errors.run.planMissing",
  "role-brain-not-approved":
    "components.runStatus.errors.run.roleBrainNotApproved",
  "role-locked": "components.runStatus.errors.run.roleLocked",
  "run-active": "components.runStatus.errors.run.runActive",
  "strategy-not-approved":
    "components.runStatus.errors.run.strategyNotApproved",
  unavailable: "components.runStatus.errors.run.unavailable",
} as const satisfies Record<SourcingRunActionErrorCode, string>;

const stopErrorKeys = {
  "already-finished": "components.runStatus.errors.stop.alreadyFinished",
  "invalid-request": "components.runStatus.errors.stop.invalidRequest",
  "not-found": "components.runStatus.errors.stop.notFound",
  "not-stoppable": "components.runStatus.errors.stop.notStoppable",
  "role-locked": "components.runStatus.errors.stop.roleLocked",
  unavailable: "components.runStatus.errors.stop.unavailable",
} as const satisfies Record<SourcingRunStopActionErrorCode, string>;

const rescoreErrorKeys = {
  conflict: "components.runStatus.errors.rescore.conflict",
  "invalid-request": "components.runStatus.errors.rescore.invalidRequest",
  "not-found": "components.runStatus.errors.rescore.notFound",
  "not-repairable": "components.runStatus.errors.rescore.notRepairable",
  "run-active": "components.runStatus.errors.rescore.runActive",
  "source-unavailable": "components.runStatus.errors.rescore.sourceUnavailable",
  unavailable: "components.runStatus.errors.rescore.unavailable",
} as const satisfies Record<
  Extract<SourcingRescoreActionState, { status: "error" }>["code"],
  string
>;

const failureKeys = {
  configuration_unavailable:
    "components.runStatus.failures.configurationUnavailable",
  provider_authentication_failed:
    "components.runStatus.failures.providerAuthenticationFailed",
  provider_credits_exhausted:
    "components.runStatus.failures.providerCreditsExhausted",
  provider_invalid_request:
    "components.runStatus.failures.providerInvalidRequest",
  provider_not_entitled: "components.runStatus.failures.providerNotEntitled",
  provider_rate_limited: "components.runStatus.failures.providerRateLimited",
  provider_response_invalid:
    "components.runStatus.failures.providerResponseInvalid",
  provider_timeout: "components.runStatus.failures.providerTimeout",
  provider_unavailable: "components.runStatus.failures.providerUnavailable",
  requester_inactive: "components.runStatus.failures.requesterInactive",
  role_inactive: "components.runStatus.failures.roleInactive",
  sourcing_run_spec_invalid:
    "components.runStatus.failures.sourcingRunSpecInvalid",
  sourcing_scoring_incomplete:
    "components.runStatus.failures.sourcingScoringIncomplete",
  sourcing_search_outcome_unknown:
    "components.runStatus.failures.sourcingSearchOutcomeUnknown",
  workflow_retries_exhausted:
    "components.runStatus.failures.workflowRetriesExhausted",
} as const;

const stopReasonKeys = {
  credit_cap: "components.runStatus.stopReasons.creditCap",
  page_cap: "components.runStatus.stopReasons.pageCap",
  pool_exhausted: "components.runStatus.stopReasons.poolExhausted",
  target_reached: "components.runStatus.stopReasons.targetReached",
} as const;

function failureKeyOf(code: string | null) {
  return code !== null && Object.hasOwn(failureKeys, code)
    ? failureKeys[code as keyof typeof failureKeys]
    : "components.runStatus.failures.unknown";
}

function stopReasonKeyOf(reason: string | null) {
  return reason !== null && Object.hasOwn(stopReasonKeys, reason)
    ? stopReasonKeys[reason as keyof typeof stopReasonKeys]
    : null;
}

/** The row's words, or null for an entry that is an outcome rather than a row
 * (the outcome is drawn from the run's own state below the rows). */
function stepText(
  t: Translate,
  step: SourcingRunStatusStepView,
): string | null {
  const code: SourcingChatRunStatusCode = step.code;
  const count = step.detailCount;
  switch (code) {
    case "read_brains":
      return step.inFlight
        ? t("components.runStatus.steps.readBrains.active")
        : t("components.runStatus.steps.readBrains.done");
    case "searching":
      return step.inFlight
        ? t("components.runStatus.steps.searching.active")
        : t("components.runStatus.steps.searching.done");
    case "reading_profiles":
      if (count === null) {
        return step.inFlight
          ? t("components.runStatus.steps.readingProfiles.activeUnknown")
          : t("components.runStatus.steps.readingProfiles.doneUnknown");
      }
      return step.inFlight
        ? t("components.runStatus.steps.readingProfiles.active", { count })
        : t("components.runStatus.steps.readingProfiles.done", { count });
    case "judging":
      if (!step.inFlight) return t("components.runStatus.steps.judging.done");
      return count === null
        ? t("components.runStatus.steps.judging.activeUnknown")
        : t("components.runStatus.steps.judging.active", { count });
    case "done":
    case "failed":
    case "stopped":
      return null;
  }
}

function StepRow({
  text,
  inFlight,
}: Readonly<{ inFlight: boolean; text: string }>) {
  return (
    <li className="flex items-center gap-2 type-body text-muted-foreground">
      {inFlight ? (
        <LoaderCircleIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
        />
      ) : (
        <CheckIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-success"
        />
      )}
      {text}
    </li>
  );
}

function ActionError({ text }: Readonly<{ text: string }>) {
  return (
    <Alert role="alert" variant="destructive">
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );
}

function StopSearchButton({
  roleId,
  runId,
}: Readonly<{ roleId: string; runId: string }>) {
  const t = useTranslations("Product.Role.sourcing");
  const [state, formAction, isPending] = useActionState(
    (previous: SourcingRunStopActionState, formData: FormData) =>
      stopSourcingRunAction(previous, formData),
    idleSourcingRunStopActionState,
  );
  useSourcingPollHold(isPending);
  return (
    <form action={formAction} className="flex flex-col items-start gap-2">
      <input name="roleId" type="hidden" value={roleId} />
      <input name="runId" type="hidden" value={runId} />
      <Button
        aria-busy={isPending}
        className="min-h-11 lg:min-h-0"
        disabled={isPending}
        size="sm"
        type="submit"
        variant="outline"
      >
        <SquareIcon aria-hidden="true" />
        {isPending
          ? t("components.runStatus.stopping")
          : t("components.runStatus.stop")}
      </Button>
      {state.status === "error" ? (
        <ActionError text={t(stopErrorKeys[state.code])} />
      ) : null}
    </form>
  );
}

/** Asks for the same approved search again, or, when only the judging of some
 * profiles failed, for the repair that judges just those. */
export function TryAgainButton({
  evaluationJobId,
  repair,
  roleId,
  runId,
  threadId,
}: Readonly<{
  evaluationJobId: string | null;
  repair: boolean;
  roleId: string;
  runId: string;
  threadId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const [runState, runAction, runPending] = useActionState(
    (previous: SourcingRunActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return runSourcingSearchAction(previous, formData);
    },
    idleSourcingRunActionState,
  );
  const [rescoreState, rescoreAction, rescorePending] = useActionState(
    (previous: SourcingRescoreActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return requestSourcingRunRescoreAction(previous, formData);
    },
    idleSourcingRescoreActionState,
  );
  const isPending = runPending || rescorePending;
  useSourcingPollHold(isPending);
  return (
    <form
      action={repair ? rescoreAction : runAction}
      className="flex flex-col items-start gap-2"
    >
      <input name="roleId" type="hidden" value={roleId} />
      <input name="runId" type="hidden" value={runId} />
      {repair ? (
        <input
          name="expectedEvaluationJobId"
          type="hidden"
          value={evaluationJobId ?? ""}
        />
      ) : (
        <input name="threadId" type="hidden" value={threadId} />
      )}
      <Button
        aria-busy={isPending}
        className="min-h-11 lg:min-h-0"
        disabled={isPending}
        size="sm"
        type="submit"
        variant="outline"
      >
        {isPending
          ? t("components.runStatus.tryingAgain")
          : t("components.runStatus.tryAgain")}
      </Button>
      <p className="type-caption text-muted-foreground">
        {repair
          ? t("components.runStatus.repairNote")
          : t("components.runStatus.tryAgainNote", { cap: defaultCostCap })}
      </p>
      {runState.status === "error" ? (
        <ActionError text={t(runErrorKeys[runState.code])} />
      ) : null}
      {rescoreState.status === "error" ? (
        <ActionError text={t(rescoreErrorKeys[rescoreState.code])} />
      ) : null}
    </form>
  );
}

function FindMoreButton({
  roleId,
  runId,
  threadId,
}: Readonly<{ roleId: string; runId: string; threadId: string }>) {
  const t = useTranslations("Product.Role.sourcing");
  const [state, formAction, isPending] = useActionState(
    (previous: SourcingRunActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return findMoreSourcingMatchesAction(previous, formData);
    },
    idleSourcingRunActionState,
  );
  useSourcingPollHold(isPending);
  // A refusal says the search cannot be continued (or has changed), so the
  // button that asked is dropped and only the reason stays.
  const refused = state.status === "error" && findMoreRefusals.has(state.code);
  return (
    <form action={formAction} className="flex flex-col items-start gap-2">
      <input name="roleId" type="hidden" value={roleId} />
      <input name="runId" type="hidden" value={runId} />
      <input name="threadId" type="hidden" value={threadId} />
      {refused ? null : (
        <Button
          aria-busy={isPending}
          className="min-h-11 lg:min-h-0"
          disabled={isPending}
          size="sm"
          type="submit"
          variant="outline"
        >
          {isPending
            ? t("components.runStatus.findingMore")
            : t("components.runStatus.findMore")}
        </Button>
      )}
      {refused ? null : (
        <p className="type-caption text-muted-foreground">
          {t("components.runStatus.findMoreNote", { cap: defaultCostCap })}
        </p>
      )}
      {state.status === "error" ? (
        <ActionError text={t(runErrorKeys[state.code])} />
      ) : null}
    </form>
  );
}

/**
 * A run's progress in the transcript: a row per step, ticked once done, then
 * how the run ended -- why it stopped in words, or why it failed with Try
 * again, or that it was stopped -- the dollars it spent against its cap, and
 * Stop search or Find more where they apply. Everything here is read from the
 * stored run and its entries; the buttons only ask for the next step, and the
 * request doors decide whether it is allowed.
 */
export function RunStatus({
  readOnly,
  roleId,
  status,
  threadId,
}: Readonly<{
  /** An archived or locked chat shows the run and offers nothing to do. */
  readOnly: boolean;
  roleId: string;
  status: SourcingRunStatusView;
  threadId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  // Profiles read replace the plain "searching" row: one row says both.
  const rows = status.steps.filter(
    (step) =>
      step.code !== "searching" ||
      !status.steps.some((other) => other.code === "reading_profiles"),
  );
  const run = status.run;
  // The poller's spend is newer than the render's while the run is going.
  const liveCost = useSourcingLiveRunCost(status.runId);
  const cost = run === null ? null : (liveCost ?? run);
  const failureKey = failureKeyOf(run?.failureCode ?? null);
  const stopReasonKey = stopReasonKeyOf(run?.stopReason ?? null);
  const canFindMore =
    !readOnly &&
    status.outcome === "completed" &&
    run !== null &&
    run.findMoreAvailable;

  return (
    <div
      aria-label={t("components.runStatus.label")}
      className="flex flex-col gap-2"
      role="group"
    >
      {rows.length === 0 ? null : (
        <ul className="flex flex-col gap-1.5">
          {rows.map((step) => {
            const text = stepText(t, step);
            return text === null ? null : (
              <StepRow inFlight={step.inFlight} key={step.code} text={text} />
            );
          })}
        </ul>
      )}

      {status.outcome === "stopped" ? (
        <p className="flex items-center gap-2 type-body text-muted-foreground">
          <SquareIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {t("components.runStatus.stopped")}
        </p>
      ) : null}

      {status.outcome === "completed" && stopReasonKey !== null ? (
        <p className="type-caption text-muted-foreground">{t(stopReasonKey)}</p>
      ) : null}

      {status.outcome === "failed" ? (
        <div
          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 type-body text-destructive"
          role="status"
        >
          <CircleAlertIcon
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0"
          />
          <div className="flex min-w-0 flex-col items-start gap-2">
            <span className="font-medium">
              {t("components.runStatus.failed")}
            </span>
            <span className="break-words">{t(failureKey)}</span>
            {run === null || readOnly ? null : (
              <TryAgainButton
                evaluationJobId={run.evaluationJobId}
                repair={run.failureCode === "sourcing_scoring_incomplete"}
                roleId={roleId}
                runId={status.runId}
                threadId={threadId}
              />
            )}
          </div>
        </div>
      ) : null}

      {cost === null ? null : (
        <p className="type-caption text-muted-foreground">
          {cost.costCapMicroUsd === null
            ? t("components.runStatus.costUncapped", {
                spent: cost.costMicroUsd / microUsdPerDollar,
              })
            : t("components.runStatus.cost", {
                cap: cost.costCapMicroUsd / microUsdPerDollar,
                spent: cost.costMicroUsd / microUsdPerDollar,
              })}
        </p>
      )}

      {status.stoppable && !readOnly ? (
        <StopSearchButton roleId={roleId} runId={status.runId} />
      ) : null}
      {canFindMore ? (
        <FindMoreButton
          roleId={roleId}
          runId={status.runId}
          threadId={threadId}
        />
      ) : null}
    </div>
  );
}
