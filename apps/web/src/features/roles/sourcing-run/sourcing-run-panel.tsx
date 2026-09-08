"use client";

import { useActionState, useEffect, useId, useState } from "react";

import type { ExactSourcingStrategyIdentity } from "@provena/contracts/browser";
import {
  AlertCircleIcon,
  CheckCircle2Icon,
  Clock3Icon,
  LoaderCircleIcon,
  PlayIcon,
  PowerIcon,
  RefreshCwIcon,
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
  requestSourcingRunAction,
} from "@/features/roles/sourcing-run/sourcing-run-actions";
import { idleSourcingRunActionState } from "@/features/roles/sourcing-run/sourcing-run-action-state";
import type {
  SourcingRunPanelState,
  SourcingRunSummaryView,
} from "@/features/roles/sourcing-run/sourcing-run-state";

const activeStatuses = new Set([
  "queued",
  "running",
  "evaluating",
  "partially_completed",
]);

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
    conflict: "conflict",
    feedback_required: "feedbackRequired",
    inactive: "inactive",
    invalid: "invalid",
    not_found: "notFound",
    unavailable: "unavailable",
  } as const;
  return keys[code as keyof typeof keys] ?? "unavailable";
}

function statusVariant(status: SourcingRunSummaryView["status"]) {
  if (status === "completed") return "success" as const;
  if (status === "failed" || status === "cancelled") return "warning" as const;
  return "info" as const;
}

function RunSummary({ run }: Readonly<{ run: SourcingRunSummaryView }>) {
  const t = useTranslations("Product.Role.sourcing.live");
  const format = useFormatter();
  return (
    <div className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2 lg:grid-cols-4">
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
          {t("summary.batch")}
        </span>
        <span>{format.number(run.requestedBatchSize)}</span>
      </div>
      <div className="flex flex-col gap-1">
        <span className="type-label text-muted-foreground">
          {t("summary.requested")}
        </span>
        <span>{format.dateTime(new Date(run.createdAt), "shortDateTime")}</span>
      </div>
      {run.status === "completed" ? (
        <div className="col-span-full text-sm text-muted-foreground">
          {t("summary.completed", {
            netNew: run.netNewCount,
            qualified: run.qualifiedCount,
            returned: run.returnedCount,
          })}
        </div>
      ) : null}
      {run.failed ? (
        <p className="col-span-full text-sm text-muted-foreground">
          {t("summary.failed")}
        </p>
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
  initialState,
  roleId,
  runIdempotencyKey,
}: Readonly<{
  activationIdempotencyKey: string;
  initialState: SourcingRunPanelState;
  roleId: string;
  runIdempotencyKey: string;
}>) {
  const t = useTranslations("Product.Role.sourcing.live");
  const router = useRouter();
  const timezoneId = useId();
  const [activationOpen, setActivationOpen] = useState(false);
  const [confirmationOpen, setConfirmationOpen] = useState(false);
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
  const run =
    initialState.summary.status === "loaded" ? initialState.summary.run : null;
  const activeRun = run !== null && activeStatuses.has(run.status);

  useEffect(() => {
    if (activationState.status === "success" || runState.status === "success") {
      router.refresh();
    }
  }, [activationState.status, router, runState.status]);

  useEffect(() => {
    if (!activeRun) return;
    const interval = window.setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        document.querySelector('[role="dialog"]') === null
      ) {
        router.refresh();
      }
    }, 5_000);
    return () => window.clearInterval(interval);
  }, [activeRun, router]);

  const batch = Number(batchSize);
  const milliCredits = initialState.policy.searchMilliCreditsPerProfile * batch;
  const estimatedCredits = milliCredits / 1_000;
  const controls = initialState.controls;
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
    runPending ||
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
          <RunSummary run={run} />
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
              <p>
                {t("request.searchEstimate", {
                  credits: estimatedCredits,
                })}
              </p>
              <p className="text-muted-foreground">
                {t("request.scoringUnavailable")}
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
        {[activationState, runState].map((state, index) =>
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
        {runState.status === "success" && runState.kind === "run" ? (
          <Alert variant="success">
            <CheckCircle2Icon aria-hidden="true" />
            <AlertTitle>{t("queued.title")}</AlertTitle>
            <AlertDescription>
              {t("queued.description", { number: runState.runNumber })}
            </AlertDescription>
          </Alert>
        ) : null}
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
              <p>
                {t("request.searchEstimate", {
                  credits: estimatedCredits,
                })}
              </p>
              <p className="text-muted-foreground">
                {t("request.scoringUnavailable")}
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

      {activeRun ? (
        <div className="flex items-center gap-2 border-t bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
          <RefreshCwIcon aria-hidden="true" data-icon="inline-start" />
          {t("polling")}
        </div>
      ) : null}
    </Card>
  );
}
