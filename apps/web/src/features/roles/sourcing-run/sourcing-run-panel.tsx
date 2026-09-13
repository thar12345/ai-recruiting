"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react";

import type { ExactSourcingStrategyIdentity } from "@provena/contracts/browser";
import {
  AlertCircleIcon,
  BanIcon,
  CheckCircle2Icon,
  Clock3Icon,
  LoaderCircleIcon,
  PlayIcon,
  PowerIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  activateRoleForSourcingAction,
  cancelSourcingRunAction,
  closeSourcingRunWithFailuresAction,
  requestSourcingRunAction,
  retrySourcingRunMissingAction,
} from "@/features/roles/sourcing-run/sourcing-run-actions";
import {
  idleSourcingRunActionState,
  type SourcingRunActionState,
} from "@/features/roles/sourcing-run/sourcing-run-action-state";
import { SourcingRunRoutesTable } from "@/features/roles/sourcing-run/sourcing-run-routes-table";
import type {
  SourcingRunPanelState,
  SourcingRunLifecycleControlView,
  SourcingRunSummaryView,
} from "@/features/roles/sourcing-run/sourcing-run-state";
import { StrategyPoolProbeForm } from "@/features/roles/strategy/strategy-pool-probe-form";

const activeStatuses = new Set([
  "queued",
  "running",
  "evaluating",
  "partially_completed",
]);

function normalizedLifecycleReason(value: string) {
  const normalized = value.normalize("NFC").trim();
  return normalized.length >= 1 && normalized.length <= 500 ? normalized : null;
}

function ExactRunControlInputs({
  idempotencyKey,
  lifecycle,
  quoteChecksum,
  reason,
  roleId,
  runId,
}: Readonly<{
  idempotencyKey: string;
  lifecycle: SourcingRunLifecycleControlView;
  quoteChecksum?: string;
  reason: string;
  roleId: string;
  runId: string;
}>) {
  return (
    <>
      <input
        name="expectedCompletionRevision"
        type="hidden"
        value={lifecycle.expectedCompletionRevision}
      />
      <input
        name="expectedGeneration"
        type="hidden"
        value={lifecycle.expectedGeneration}
      />
      <input
        name="expectedProgressChecksum"
        type="hidden"
        value={lifecycle.expectedProgressChecksum}
      />
      {quoteChecksum === undefined ? null : (
        <input
          name="expectedQuoteChecksum"
          type="hidden"
          value={quoteChecksum}
        />
      )}
      <input name="confirmed" type="hidden" value="true" />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <input name="reason" type="hidden" value={reason} />
      <input name="roleId" type="hidden" value={roleId} />
      <input name="sourcingRunId" type="hidden" value={runId} />
    </>
  );
}

function LifecycleReasonField({
  id,
  onChange,
  value,
}: Readonly<{
  id: string;
  onChange: (value: string) => void;
  value: string;
}>) {
  const t = useTranslations("Product.Role.sourcing.live");
  const normalized = normalizedLifecycleReason(value);
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  return (
    <Field data-invalid={normalized === null}>
      <FieldLabel htmlFor={id}>{t("lifecycle.reasonLabel")}</FieldLabel>
      <Textarea
        aria-describedby={`${helpId}${normalized === null ? ` ${errorId}` : ""}`}
        aria-invalid={normalized === null}
        autoComplete="off"
        id={id}
        maxLength={500}
        onChange={(event) => onChange(event.target.value)}
        required
        value={value}
      />
      <FieldDescription id={helpId}>
        {t("lifecycle.reasonDescription")}
      </FieldDescription>
      {normalized === null ? (
        <p className="type-caption text-destructive" id={errorId}>
          {t("lifecycle.reasonError")}
        </p>
      ) : null}
    </Field>
  );
}

function DialogActionError({
  state,
}: Readonly<{ state: SourcingRunActionState }>) {
  const t = useTranslations("Product.Role.sourcing.live");
  if (state.status !== "error") return null;
  return (
    <Alert variant="destructive">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>{t("actionError.title")}</AlertTitle>
      <AlertDescription className="flex flex-col gap-1">
        <span>{t(`actionError.errors.${actionErrorKey(state.code)}`)}</span>
        <span className="font-mono type-caption break-all">
          {t("actionError.correlation", { id: state.correlationId })}
        </span>
      </AlertDescription>
    </Alert>
  );
}

function RetryUnconfirmed({
  state,
}: Readonly<{ state: SourcingRunActionState }>) {
  const t = useTranslations("Product.Role.sourcing.live");
  if (state.status !== "unconfirmed") return null;
  return (
    <Alert variant="warning">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("lifecycle.retry.unconfirmed.title")}</AlertTitle>
      <AlertDescription className="flex flex-col gap-1">
        <span>{t("lifecycle.retry.unconfirmed.description")}</span>
        <span className="font-mono type-caption break-all">
          {t("actionError.correlation", { id: state.correlationId })}
        </span>
      </AlertDescription>
    </Alert>
  );
}

function ExactStrategyInputs({
  strategy,
}: Readonly<{ strategy: ExactSourcingStrategyIdentity }>) {
  return (
    <>
      <input
        name="strategyApprovalId"
        type="hidden"
        value={strategy.approvalId}
      />
      <input
        name="strategyCompanyBrainVersionId"
        type="hidden"
        value={strategy.companyBrainVersionId}
      />
      <input
        name="strategyCompanyId"
        type="hidden"
        value={strategy.companyId}
      />
      <input
        name="strategyContentChecksum"
        type="hidden"
        value={strategy.contentChecksum}
      />
      <input
        name="strategyGroundingChecksum"
        type="hidden"
        value={strategy.groundingChecksum}
      />
      <input
        name="strategyRoleBrainVersionId"
        type="hidden"
        value={strategy.roleBrainVersionId}
      />
      <input name="strategyId" type="hidden" value={strategy.strategyId} />
      <input
        name="strategyRootLockVersion"
        type="hidden"
        value={strategy.strategyRootLockVersion}
      />
      <input
        name="strategyVersionId"
        type="hidden"
        value={strategy.strategyVersionId}
      />
    </>
  );
}

function actionErrorKey(code: string) {
  const keys = {
    account_not_ready: "accountNotReady",
    active_exists: "activeExists",
    budget_exhausted: "budgetExhausted",
    conflict: "conflict",
    feedback_required: "feedbackRequired",
    inactive: "inactive",
    invalid: "invalid",
    not_found: "notFound",
    retry_unavailable: "retryUnavailable",
    terminal: "terminal",
    unavailable: "unavailable",
  } as const;
  return keys[code as keyof typeof keys] ?? "unavailable";
}

function failureMessageKey(code: string | null) {
  const keys = {
    budget_exhausted: "budgetExhausted",
    cancelled: "cancelled",
    cancelled_by_member: "cancelled",
    closed_with_failures: "partialResultsRetained",
    configuration_unavailable: "configurationUnavailable",
    dispatch_failed: "dispatchFailed",
    invalid_evidence: "invalidEvidence",
    invalid_output: "invalidOutput",
    lifecycle_stopped: "lifecycleStopped",
    partial_results_retained: "partialResultsRetained",
    provider_refused: "providerRefused",
    provider_timeout: "providerTimeout",
    retries_exhausted: "retriesExhausted",
    scoring_incomplete: "scoringIncomplete",
  } as const;
  return code === null
    ? "unknown"
    : (keys[code as keyof typeof keys] ?? "unknown");
}

function statusVariant(status: SourcingRunSummaryView["status"]) {
  if (status === "completed") return "success" as const;
  if (status === "failed" || status === "cancelled") return "warning" as const;
  return "info" as const;
}

function RunSummary({ run }: Readonly<{ run: SourcingRunSummaryView }>) {
  const t = useTranslations("Product.Role.sourcing.live");
  const format = useFormatter();
  const unknownCost =
    run.cost.search.unknownMaximumMilliCredits > 0 ||
    run.cost.scoring.unknownMaximumMilliUsd > 0;
  return (
    <div className="flex flex-col gap-4 rounded-lg border p-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <div className="flex flex-col gap-1">
          <span className="type-label text-muted-foreground">
            {t("summary.run")}
          </span>
          <span>{t("summary.runNumber", { number: run.runNumber })}</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="type-label text-muted-foreground">
            {t("summary.status")}
          </span>
          <span>
            <Badge variant={statusVariant(run.status)}>
              {t(`statuses.${run.status}`)}
            </Badge>
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="type-label text-muted-foreground">
            {t("summary.generation")}
          </span>
          <span>
            {t("summary.generationValue", { number: run.workGeneration })}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="type-label text-muted-foreground">
            {t("summary.completionRevision")}
          </span>
          <span>
            {run.completion === null
              ? t("summary.notCompleted")
              : t("summary.completionRevisionValue", {
                  number: run.completion.revision,
                })}
          </span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="type-label text-muted-foreground">
            {t("summary.batch")}
          </span>
          <span>{format.number(run.requestedBatchSize)}</span>
        </div>
        <div className="flex flex-col gap-1">
          <span className="type-label text-muted-foreground">
            {t("summary.requested")}
          </span>
          <span>
            {format.dateTime(new Date(run.createdAt), "shortDateTime")}
          </span>
        </div>
      </div>

      <Separator />
      <section aria-labelledby={`sourcing-run-${run.runId}-progress`}>
        <h3 className="font-medium" id={`sourcing-run-${run.runId}-progress`}>
          {t("summary.progressTitle")}
        </h3>
        <div className="mt-1 grid gap-1 text-sm text-muted-foreground">
          <p>
            {t("summary.resultProgress", {
              distinct: run.progress.distinctResults,
              eligible: run.progress.eligible,
              excluded: run.progress.exclusions.total,
              quarantined: run.progress.quarantined,
              returned: run.progress.returned,
              surfaced: run.progress.newlySurfaced,
            })}
          </p>
          <p>
            {t("summary.evaluationProgress", {
              cancelled: run.progress.scoring.cancelled,
              deadLettered: run.progress.scoring.deadLettered,
              failed: run.progress.scoring.failed,
              pending: run.progress.scoring.pending,
              processing: run.progress.scoring.processing,
              succeeded: run.progress.scoring.succeeded,
            })}
          </p>
          <p className="type-caption">
            {run.countsProvisional
              ? t("summary.progressProvisional")
              : t("summary.progressSettled")}
          </p>
          <p>
            {t("summary.tierProgress", {
              tier1: run.progress.tier1,
              tier2: run.progress.tier2,
              tier3: run.progress.tier3,
              qualified: run.progress.qualified,
              limitedEvidence: run.progress.limitedEvidence,
              manualReview: run.progress.manualReview,
            })}
          </p>
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section aria-labelledby={`sourcing-run-${run.runId}-reviewability`}>
          <h3
            className="font-medium"
            id={`sourcing-run-${run.runId}-reviewability`}
          >
            {t("summary.reviewabilityTitle")}
          </h3>
          <p className="mt-1 text-sm">
            {t("summary.reviewability", run.currentReviewability)}
          </p>
          <p className="mt-1 type-caption text-muted-foreground">
            {t("summary.reviewabilityNote")}
          </p>
        </section>
        <section aria-labelledby={`sourcing-run-${run.runId}-cost`}>
          <h3 className="font-medium" id={`sourcing-run-${run.runId}-cost`}>
            {t("summary.costTitle")}
          </h3>
          <div className="mt-1 grid gap-1 text-sm text-muted-foreground">
            <p>
              {t("summary.searchCost", {
                actual: run.cost.search.measuredMilliCredits,
                authorized: run.cost.search.authorizedMilliCredits,
              })}
            </p>
            <p>
              {t("summary.scoringCost", {
                actual: run.cost.scoring.measuredMilliUsd,
                authorized: run.cost.scoring.authorizedMilliUsd,
                reserved: run.cost.scoring.reservedMilliUsd,
              })}
            </p>
            <p>
              {unknownCost
                ? t("summary.unknownCost", {
                    scoring: run.cost.scoring.unknownMaximumMilliUsd,
                    search: run.cost.search.unknownMaximumMilliCredits,
                  })
                : t("summary.knownCost")}
            </p>
          </div>
        </section>
      </div>

      {run.status === "completed" ? (
        <p className="text-sm text-muted-foreground">
          {t("summary.completed", {
            netNew: run.netNewCount,
            qualified: run.qualifiedCount,
            returned: run.returnedCount,
          })}
        </p>
      ) : null}
      {run.failed || run.status === "failed" || run.status === "cancelled" ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("failure.title")}</AlertTitle>
          <AlertDescription>
            {t(`failure.codes.${failureMessageKey(run.failureCode)}`)}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

export function SourcingRunPanelSkeleton() {
  const t = useTranslations("Product.Role.sourcing.live");
  return (
    <Card aria-busy="true" aria-label={t("loading")}>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-3">
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </CardContent>
    </Card>
  );
}

export function SourcingRunPanel({
  activationIdempotencyKey,
  cancelIdempotencyKey,
  closeIdempotencyKey,
  initialState,
  retryIdempotencyKey,
  roleId,
  runIdempotencyKey,
}: Readonly<{
  activationIdempotencyKey: string;
  cancelIdempotencyKey: string;
  closeIdempotencyKey: string;
  initialState: SourcingRunPanelState;
  retryIdempotencyKey: string;
  roleId: string;
  runIdempotencyKey: string;
}>) {
  const t = useTranslations("Product.Role.sourcing.live");
  const format = useFormatter();
  const router = useRouter();
  const cancelReasonId = useId();
  const closeReasonId = useId();
  const retryReasonId = useId();
  const timezoneId = useId();
  const [activationOpen, setActivationOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
  const [retryOpen, setRetryOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [closeReason, setCloseReason] = useState("");
  const [retryReason, setRetryReason] = useState("");
  const [batchSize, setBatchSize] = useState(
    String(initialState.policy.defaultBatchSize),
  );
  const [timeZone, setTimeZone] = useState("UTC");
  const [activationState, activationAction, activationPending] = useActionState(
    activateRoleForSourcingAction,
    idleSourcingRunActionState,
  );
  const [runState, runAction, runPending] = useActionState(
    requestSourcingRunAction,
    idleSourcingRunActionState,
  );
  const [retryState, retryAction, retryPending] = useActionState(
    retrySourcingRunMissingAction,
    idleSourcingRunActionState,
  );
  const [closeState, closeAction, closePending] = useActionState(
    closeSourcingRunWithFailuresAction,
    idleSourcingRunActionState,
  );
  const [cancelState, cancelAction, cancelPending] = useActionState(
    cancelSourcingRunAction,
    idleSourcingRunActionState,
  );
  const [refreshPending, startRefresh] = useTransition();
  const refreshInFlight = useRef(false);
  const run =
    initialState.summary.status === "loaded" ? initialState.summary.run : null;
  const lifecycle =
    initialState.summary.status === "loaded"
      ? initialState.summary.controls
      : null;
  const activeRun = run !== null && activeStatuses.has(run.status);
  const normalizedCancelReason = normalizedLifecycleReason(cancelReason);
  const normalizedCloseReason = normalizedLifecycleReason(closeReason);
  const normalizedRetryReason = normalizedLifecycleReason(retryReason);
  const mutationPending =
    activationPending ||
    runPending ||
    retryPending ||
    closePending ||
    cancelPending;
  const a5DialogOpen =
    (activationOpen && activationState.status !== "success") ||
    (confirmationOpen && runState.status !== "success") ||
    (retryOpen && retryState.status !== "success") ||
    (closeOpen && closeState.status !== "success") ||
    (cancelOpen && cancelState.status !== "success");

  const refreshPanel = useCallback(() => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    startRefresh(() => router.refresh());
  }, [router]);

  useEffect(() => {
    if (!refreshPending) refreshInFlight.current = false;
  }, [refreshPending]);

  useEffect(() => {
    if (
      activationState.status === "success" ||
      runState.status === "success" ||
      retryState.status === "success" ||
      closeState.status === "success" ||
      cancelState.status === "success"
    ) {
      refreshPanel();
    }
  }, [
    activationState.status,
    cancelState.status,
    closeState.status,
    refreshPanel,
    retryState.status,
    runState.status,
  ]);

  useEffect(() => {
    if (!activeRun) return;
    const interval = window.setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        !mutationPending &&
        !a5DialogOpen &&
        !refreshInFlight.current &&
        document.querySelector('[role="dialog"],[role="alertdialog"]') === null
      ) {
        refreshPanel();
      }
    }, 5_000);
    return () => window.clearInterval(interval);
  }, [activeRun, a5DialogOpen, mutationPending, refreshPanel]);

  const batch = Number(batchSize);
  const controls = initialState.controls;
  // A Run reserves every company cohort route's Company Search ceiling beside
  // the person Search, so the preview names both.
  const cohortMilliCredits =
    controls.status === "loaded" ? controls.cohortCompanySearchMilliCredits : 0;
  const milliCredits =
    initialState.policy.searchMilliCreditsPerProfile * batch +
    cohortMilliCredits;
  const estimatedCredits = milliCredits / 1_000;
  const searchEstimate =
    cohortMilliCredits > 0
      ? t("request.searchEstimateWithCohorts", {
          cohortCredits: cohortMilliCredits / 1_000,
          credits: estimatedCredits,
        })
      : t("request.searchEstimate", { credits: estimatedCredits });
  const scoringEstimate =
    controls.status === "loaded" &&
    controls.executionAvailable &&
    controls.scoringReservationMilliUsdPerCandidate !== null
      ? (controls.scoringReservationMilliUsdPerCandidate * batch) / 1_000
      : null;
  const feedbackBlocked =
    controls.status === "loaded" &&
    (controls.feedback.outcome === "required" ||
      controls.feedback.outcome === "stale");
  const startDisabled =
    controls.status !== "loaded" ||
    !controls.roleActive ||
    !controls.executionAvailable ||
    feedbackBlocked ||
    activeRun ||
    mutationPending ||
    runState.status === "success";

  return (
    <Card aria-labelledby="sourcing-run-title" data-slot="sourcing-run-panel">
      <CardHeader>
        <CardTitle>
          <h2 id="sourcing-run-title">{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
        <CardAction>
          {activeRun || runState.status === "success" ? (
            <Badge variant="info">
              <Clock3Icon aria-hidden="true" data-icon="inline-start" />
              {t("pendingBadge")}
            </Badge>
          ) : null}
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {initialState.summary.status === "unavailable" ? (
          <Alert variant="warning">
            <AlertCircleIcon aria-hidden="true" />
            <AlertTitle>{t("readUnavailable.title")}</AlertTitle>
            <AlertDescription>
              {t("readUnavailable.description")}
            </AlertDescription>
          </Alert>
        ) : run === null ? (
          <div className="rounded-lg border border-dashed p-4">
            <p className="font-medium">{t("empty.title")}</p>
            <p className="text-sm text-muted-foreground">
              {t("empty.description")}
            </p>
          </div>
        ) : (
          <>
            <RunSummary run={run} />
            <SourcingRunRoutesTable
              runId={run.runId}
              view={initialState.routes}
            />
          </>
        )}

        {controls.status === "unavailable" ? (
          <Alert variant="warning">
            <AlertCircleIcon aria-hidden="true" />
            <AlertTitle>{t("controlsUnavailable.title")}</AlertTitle>
            <AlertDescription>
              {t("controlsUnavailable.description")}
            </AlertDescription>
          </Alert>
        ) : !controls.roleActive ? (
          <div className="flex flex-col items-start gap-3 rounded-lg border p-4">
            <div>
              <p className="font-medium">{t("activation.title")}</p>
              <p className="text-sm text-muted-foreground">
                {t("activation.description")}
              </p>
            </div>
            <Button
              type="button"
              onClick={() => {
                const detected =
                  Intl.DateTimeFormat().resolvedOptions().timeZone;
                if (detected) setTimeZone(detected);
                setActivationOpen(true);
              }}
            >
              <PowerIcon aria-hidden="true" data-icon="inline-start" />
              {t("activation.open")}
            </Button>
          </div>
        ) : (
          <div className="grid items-end gap-4 rounded-lg border p-4 md:grid-cols-[minmax(12rem,1fr)_minmax(16rem,2fr)_auto]">
            <Field>
              <FieldLabel htmlFor="sourcing-run-batch-size">
                {t("request.batchLabel")}
              </FieldLabel>
              <Select
                items={initialState.policy.batchSizes.map((count) => ({
                  label: t("request.batchOption", { count }),
                  value: String(count),
                }))}
                onValueChange={(value) => {
                  if (value !== null) setBatchSize(value);
                }}
                value={batchSize}
              >
                <SelectTrigger id="sourcing-run-batch-size">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="start" alignItemWithTrigger={false}>
                  <SelectGroup>
                    {initialState.policy.batchSizes.map((count) => (
                      <SelectItem key={count} value={String(count)}>
                        {t("request.batchOption", { count })}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
            <div className="flex flex-col gap-1 text-sm">
              <p>{searchEstimate}</p>
              <p className="text-muted-foreground">
                {scoringEstimate === null
                  ? t("request.scoringUnavailable")
                  : t("request.scoringEstimate", {
                      amount: format.number(scoringEstimate, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      }),
                    })}
              </p>
            </div>
            <Button
              disabled={startDisabled}
              onClick={() => setConfirmationOpen(true)}
              type="button"
            >
              <PlayIcon aria-hidden="true" data-icon="inline-start" />
              {activeRun ? t("request.active") : t("request.open")}
            </Button>
          </div>
        )}

        {controls.status === "loaded" && controls.roleActive ? (
          <div className="rounded-lg border p-4">
            <StrategyPoolProbeForm
              roleId={roleId}
              strategyVersionId={controls.exactStrategy.strategyVersionId}
            />
          </div>
        ) : null}

        {run !== null && lifecycle !== null && activeRun ? (
          <section
            aria-labelledby="sourcing-run-lifecycle-title"
            className="flex flex-col gap-3 rounded-lg border p-4"
          >
            <div>
              <h3 className="font-medium" id="sourcing-run-lifecycle-title">
                {t("lifecycle.title")}
              </h3>
              <p className="text-sm text-muted-foreground">
                {t("lifecycle.description")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={
                  lifecycle.retryMissing.status !== "eligible" ||
                  mutationPending
                }
                onClick={() => setRetryOpen(true)}
                type="button"
              >
                <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
                {t("lifecycle.retry.open")}
              </Button>
              <Button
                disabled={!lifecycle.canCloseWithFailures || mutationPending}
                onClick={() => setCloseOpen(true)}
                type="button"
                variant="outline"
              >
                <TriangleAlertIcon
                  aria-hidden="true"
                  data-icon="inline-start"
                />
                {t("lifecycle.close.open")}
              </Button>
              <Button
                disabled={!lifecycle.canCancel || mutationPending}
                onClick={() => setCancelOpen(true)}
                type="button"
                variant="outline"
              >
                <BanIcon aria-hidden="true" data-icon="inline-start" />
                {t("lifecycle.cancelRun.open")}
              </Button>
            </div>
            {lifecycle.retryMissing.status === "ineligible" ? (
              <p className="type-caption text-muted-foreground">
                {t(
                  `lifecycle.retry.ineligible.${lifecycle.retryMissing.eligibility}`,
                )}
              </p>
            ) : null}
          </section>
        ) : null}

        {controls.status === "loaded" && !controls.executionAvailable ? (
          <Alert variant="warning">
            <AlertCircleIcon aria-hidden="true" />
            <AlertTitle>{t("executionUnavailable.title")}</AlertTitle>
            <AlertDescription>
              {t("executionUnavailable.description")}
            </AlertDescription>
          </Alert>
        ) : null}
        {feedbackBlocked ? (
          <Alert variant="warning">
            <AlertCircleIcon aria-hidden="true" />
            <AlertTitle>{t("feedbackRequired.title")}</AlertTitle>
            <AlertDescription>
              {t("feedbackRequired.description")}
            </AlertDescription>
          </Alert>
        ) : null}
        {[activationState, runState, retryState, closeState, cancelState].map(
          (state, index) =>
            state.status === "error" ? (
              <Alert key={index} variant="destructive">
                <AlertCircleIcon aria-hidden="true" />
                <AlertTitle>{t("actionError.title")}</AlertTitle>
                <AlertDescription className="flex flex-col gap-1">
                  <span>
                    {t(`actionError.errors.${actionErrorKey(state.code)}`)}
                  </span>
                  <span className="font-mono type-caption break-all">
                    {t("actionError.correlation", { id: state.correlationId })}
                  </span>
                </AlertDescription>
              </Alert>
            ) : null,
        )}
        <RetryUnconfirmed state={retryState} />
        {runState.status === "success" && runState.kind === "run" ? (
          <Alert variant="success">
            <CheckCircle2Icon aria-hidden="true" />
            <AlertTitle>{t("queued.title")}</AlertTitle>
            <AlertDescription>
              {t("queued.description", { number: runState.runNumber })}
            </AlertDescription>
          </Alert>
        ) : null}
        {[retryState, closeState, cancelState].map((state) =>
          state.status === "success" &&
          state.kind !== "activation" &&
          state.kind !== "run" ? (
            <Alert key={state.kind} variant="success">
              <CheckCircle2Icon aria-hidden="true" />
              <AlertTitle>{t("lifecycle.title")}</AlertTitle>
              <AlertDescription>
                {t(`lifecycle.success.${state.kind}`)}
              </AlertDescription>
            </Alert>
          ) : null,
        )}
      </CardContent>

      {controls.status === "loaded" ? (
        <Dialog
          onOpenChange={(open) => {
            if (!activationPending) setActivationOpen(open);
          }}
          open={activationOpen && activationState.status !== "success"}
        >
          <DialogContent closeDisabled={activationPending}>
            <DialogHeader>
              <DialogTitle>{t("activation.dialogTitle")}</DialogTitle>
              <DialogDescription>
                {t("activation.dialogDescription")}
              </DialogDescription>
            </DialogHeader>
            <form action={activationAction} className="flex flex-col gap-4">
              <ExactStrategyInputs strategy={controls.exactStrategy} />
              <input
                name="expectedRoleLockVersion"
                type="hidden"
                value={controls.roleLockVersion}
              />
              <input
                name="idempotencyKey"
                type="hidden"
                value={activationIdempotencyKey}
              />
              <input name="roleId" type="hidden" value={roleId} />
              <Field>
                <FieldLabel htmlFor={timezoneId}>
                  {t("activation.timeZoneLabel")}
                </FieldLabel>
                <Input
                  autoComplete="off"
                  id={timezoneId}
                  name="reviewedTimeZone"
                  onChange={(event) => setTimeZone(event.target.value)}
                  required
                  value={timeZone}
                />
                <FieldDescription>
                  {t("activation.timeZoneDescription")}
                </FieldDescription>
              </Field>
              <DialogFooter>
                <DialogClose
                  render={
                    <Button
                      disabled={activationPending}
                      type="button"
                      variant="outline"
                    />
                  }
                >
                  {t("cancel")}
                </DialogClose>
                <Button disabled={activationPending} type="submit">
                  {activationPending ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="animate-spin"
                      data-icon="inline-start"
                    />
                  ) : (
                    <PowerIcon aria-hidden="true" data-icon="inline-start" />
                  )}
                  {activationPending
                    ? t("activation.activating")
                    : t("activation.confirm")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {controls.status === "loaded" ? (
        <Dialog
          onOpenChange={(open) => {
            if (!runPending) setConfirmationOpen(open);
          }}
          open={confirmationOpen && runState.status !== "success"}
        >
          <DialogContent closeDisabled={runPending}>
            <DialogHeader>
              <DialogTitle>{t("request.dialogTitle")}</DialogTitle>
              <DialogDescription>
                {t("request.dialogDescription", { count: batch })}
              </DialogDescription>
            </DialogHeader>
            <div className="rounded-lg border p-3 text-sm">
              <p>{searchEstimate}</p>
              <p className="text-muted-foreground">
                {scoringEstimate === null
                  ? t("request.scoringUnavailable")
                  : t("request.scoringEstimate", {
                      amount: format.number(scoringEstimate, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      }),
                    })}
              </p>
            </div>
            <form action={runAction} className="flex flex-col gap-4">
              <ExactStrategyInputs strategy={controls.exactStrategy} />
              <input
                name="expectedRoleLockVersion"
                type="hidden"
                value={controls.roleLockVersion}
              />
              <input
                name="idempotencyKey"
                type="hidden"
                value={runIdempotencyKey}
              />
              <input name="requestedBatchSize" type="hidden" value={batch} />
              <input name="roleId" type="hidden" value={roleId} />
              <input
                name="strategyFeedbackReviewId"
                type="hidden"
                value={
                  controls.feedback.outcome === "accepted"
                    ? controls.feedback.strategyFeedbackReviewId
                    : ""
                }
              />
              <DialogFooter>
                <DialogClose
                  render={
                    <Button
                      disabled={runPending}
                      type="button"
                      variant="outline"
                    />
                  }
                >
                  {t("cancel")}
                </DialogClose>
                <Button disabled={runPending || startDisabled} type="submit">
                  {runPending ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="animate-spin"
                      data-icon="inline-start"
                    />
                  ) : (
                    <PlayIcon aria-hidden="true" data-icon="inline-start" />
                  )}
                  {runPending ? t("request.requesting") : t("request.confirm")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {run !== null &&
      lifecycle !== null &&
      lifecycle.retryMissing.status === "eligible" ? (
        <Dialog
          onOpenChange={(open) => {
            if (!retryPending) setRetryOpen(open);
          }}
          open={retryOpen && retryState.status !== "success"}
        >
          <DialogContent closeDisabled={retryPending} className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>{t("lifecycle.retry.title")}</DialogTitle>
              <DialogDescription>
                {t("lifecycle.retry.description")}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-1 rounded-lg border p-3 text-sm">
              <p>
                {t("lifecycle.retry.eligibleWork", {
                  count:
                    lifecycle.retryMissing.quote.evaluationReplacementCount,
                })}
              </p>
              <p>
                {t("lifecycle.retry.searchCeiling", {
                  amount:
                    lifecycle.retryMissing.quote.additionalSearchMilliCredits,
                  count: lifecycle.retryMissing.quote.searchReplacementRequired
                    ? 1
                    : 0,
                })}
              </p>
              <p>
                {t("lifecycle.retry.scoringCeiling", {
                  amount:
                    lifecycle.retryMissing.quote.additionalScoringMilliUsd,
                  count:
                    lifecycle.retryMissing.quote.evaluationReplacementCount,
                })}
              </p>
              <p className="text-muted-foreground">
                {t("lifecycle.retry.unknownSpend", {
                  scoring:
                    lifecycle.retryMissing.quote.retainedUnknownScoringMilliUsd,
                  search:
                    lifecycle.retryMissing.quote
                      .retainedUnknownSearchMilliCredits,
                })}
              </p>
            </div>
            <form action={retryAction} className="flex flex-col gap-4">
              <ExactRunControlInputs
                idempotencyKey={retryIdempotencyKey}
                lifecycle={lifecycle}
                quoteChecksum={lifecycle.retryMissing.quote.quoteChecksum}
                reason={normalizedRetryReason ?? ""}
                roleId={roleId}
                runId={run.runId}
              />
              <DialogActionError state={retryState} />
              <RetryUnconfirmed state={retryState} />
              <LifecycleReasonField
                id={retryReasonId}
                onChange={setRetryReason}
                value={retryReason}
              />
              <DialogFooter>
                <DialogClose
                  render={
                    <Button
                      disabled={retryPending}
                      type="button"
                      variant="outline"
                    />
                  }
                >
                  {t("cancel")}
                </DialogClose>
                <Button
                  disabled={retryPending || normalizedRetryReason === null}
                  type="submit"
                >
                  {retryPending ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="animate-spin"
                      data-icon="inline-start"
                    />
                  ) : (
                    <RotateCcwIcon
                      aria-hidden="true"
                      data-icon="inline-start"
                    />
                  )}
                  {retryPending
                    ? t("lifecycle.retry.pending")
                    : t("lifecycle.retry.confirm")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {run !== null && lifecycle !== null ? (
        <Dialog
          onOpenChange={(open) => {
            if (!closePending) setCloseOpen(open);
          }}
          open={closeOpen && closeState.status !== "success"}
        >
          <DialogContent closeDisabled={closePending}>
            <DialogHeader>
              <DialogTitle>{t("lifecycle.close.title")}</DialogTitle>
              <DialogDescription>
                {t("lifecycle.close.description")}
              </DialogDescription>
            </DialogHeader>
            <form action={closeAction} className="flex flex-col gap-4">
              <ExactRunControlInputs
                idempotencyKey={closeIdempotencyKey}
                lifecycle={lifecycle}
                reason={normalizedCloseReason ?? ""}
                roleId={roleId}
                runId={run.runId}
              />
              <DialogActionError state={closeState} />
              <LifecycleReasonField
                id={closeReasonId}
                onChange={setCloseReason}
                value={closeReason}
              />
              <DialogFooter>
                <DialogClose
                  render={
                    <Button
                      disabled={closePending}
                      type="button"
                      variant="outline"
                    />
                  }
                >
                  {t("cancel")}
                </DialogClose>
                <Button
                  disabled={closePending || normalizedCloseReason === null}
                  type="submit"
                  variant="destructive"
                >
                  {closePending ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="animate-spin"
                      data-icon="inline-start"
                    />
                  ) : (
                    <TriangleAlertIcon
                      aria-hidden="true"
                      data-icon="inline-start"
                    />
                  )}
                  {closePending
                    ? t("lifecycle.close.pending")
                    : t("lifecycle.close.confirm")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {run !== null && lifecycle !== null ? (
        <Dialog
          onOpenChange={(open) => {
            if (!cancelPending) setCancelOpen(open);
          }}
          open={cancelOpen && cancelState.status !== "success"}
        >
          <DialogContent closeDisabled={cancelPending}>
            <DialogHeader>
              <DialogTitle>{t("lifecycle.cancelRun.title")}</DialogTitle>
              <DialogDescription>
                {t("lifecycle.cancelRun.description")}
              </DialogDescription>
            </DialogHeader>
            <form action={cancelAction} className="flex flex-col gap-4">
              <ExactRunControlInputs
                idempotencyKey={cancelIdempotencyKey}
                lifecycle={lifecycle}
                reason={normalizedCancelReason ?? ""}
                roleId={roleId}
                runId={run.runId}
              />
              <DialogActionError state={cancelState} />
              <LifecycleReasonField
                id={cancelReasonId}
                onChange={setCancelReason}
                value={cancelReason}
              />
              <DialogFooter>
                <DialogClose
                  render={
                    <Button
                      disabled={cancelPending}
                      type="button"
                      variant="outline"
                    />
                  }
                >
                  {t("cancel")}
                </DialogClose>
                <Button
                  disabled={cancelPending || normalizedCancelReason === null}
                  type="submit"
                  variant="destructive"
                >
                  {cancelPending ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="animate-spin"
                      data-icon="inline-start"
                    />
                  ) : (
                    <BanIcon aria-hidden="true" data-icon="inline-start" />
                  )}
                  {cancelPending
                    ? t("lifecycle.cancelRun.pending")
                    : t("lifecycle.cancelRun.confirm")}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {activeRun ? (
        <div className="flex items-center gap-2 border-t bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
          <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
          {t("polling")}
        </div>
      ) : null}
    </Card>
  );
}
