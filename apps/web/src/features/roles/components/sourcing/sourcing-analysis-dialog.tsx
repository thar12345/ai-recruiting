"use client";

import { useActionState, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleIcon,
  LoaderCircleIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  applySourcingAnalysisSuggestionAction,
  setSourcingAnalysisSuggestionStatusAction,
} from "@/features/roles/sourcing-actions";
import {
  idleSourcingAnalysisSuggestionActionState,
  type SourcingAnalysisSuggestionActionErrorCode,
  type SourcingAnalysisSuggestionActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingAnalysisChangeLineView,
  SourcingAnalysisSuggestionView,
  SourcingAnalysisView,
} from "@/features/roles/sourcing-view-model";
import { cn } from "@/lib/utils";
import { useSourcingPollHold } from "./sourcing-status-poller";

type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

/** Every control is at least 44px tall on a phone, and compact again from `sm`. */
const touchTarget = "min-h-11 sm:min-h-0";

const suggestionErrorKeys = {
  applied: "applied",
  conflict: "conflict",
  dismissed: "dismissed",
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "role-brain-not-approved": "roleBrainNotApproved",
  "role-locked": "roleLocked",
  stale: "stale",
  unavailable: "unavailable",
} as const satisfies Record<SourcingAnalysisSuggestionActionErrorCode, string>;

const verdictKeys = {
  about_right: "aboutRight",
  too_broad: "tooBroad",
  too_niche: "tooNiche",
} as const;

const kindKeys = {
  add_preference: "addPreference",
  add_requirement: "addRequirement",
  change_pool_filter: "changePoolFilter",
  remove_preference: "removePreference",
  remove_requirement: "removeRequirement",
} as const;

const impactKeys = {
  narrows: "narrows",
  order_only: "orderOnly",
  widens: "widens",
} as const;

function failureKey(errorCode: string | null) {
  switch (errorCode) {
    case "configuration_unavailable":
      return "configurationUnavailable";
    case "provider_credits_exhausted":
      return "providerCreditsExhausted";
    case "provider_refused":
      return "providerRefused";
    case "provider_timeout":
      return "providerTimeout";
    case "sourcing_chat_output_invalid":
      return "outputInvalid";
    case "sourcing_chat_base_stale":
      return "baseStale";
    case "workflow_retries_exhausted":
      return "workflowRetriesExhausted";
    default:
      return "unknown";
  }
}

/** Which of the three steps is in progress, from the running turn's label. */
function activeStep(progressLabel: string): 0 | 1 | 2 {
  switch (progressLabel) {
    case "queued":
    case "drafting_filters":
    case "looking_up":
    case "exploring_values":
    case "finding_companies":
      return 0;
    case "estimating":
    case "previewing_people":
      return 1;
    default:
      return 2;
  }
}

function RunningStep({
  current,
  done,
  label,
  t,
}: Readonly<{ current: boolean; done: boolean; label: string; t: Translate }>) {
  return (
    <li
      className={cn(
        "flex items-center gap-2 type-body",
        !done && !current && "text-muted-foreground",
        current && "font-medium",
      )}
    >
      {done ? (
        <CircleCheckIcon aria-hidden="true" className="size-4 text-success" />
      ) : current ? (
        <CircleDotIcon
          aria-hidden="true"
          className="size-4 text-primary motion-safe:animate-pulse"
        />
      ) : (
        <CircleIcon aria-hidden="true" className="size-4" />
      )}
      <span>{label}</span>
      <span className="sr-only">
        {done
          ? t("analysis.running.stepDone")
          : current
            ? t("analysis.running.stepInProgress")
            : t("analysis.running.stepWaiting")}
      </span>
    </li>
  );
}

function RunningState({
  analysis,
  t,
  version,
}: Readonly<{
  analysis: SourcingAnalysisView;
  t: Translate;
  version: number | null;
}>) {
  const active = activeStep(analysis.progressLabel);
  const steps = [
    t("analysis.running.stepRead"),
    t("analysis.running.stepSample"),
    t("analysis.running.stepWrite"),
  ] as const;
  return (
    <div
      className="flex flex-col items-center gap-3 px-6 py-8 text-center"
      role="status"
    >
      <LoaderCircleIcon
        aria-hidden="true"
        className="size-10 animate-spin text-primary motion-reduce:animate-none"
      />
      <p className="type-card-title">{t("analysis.running.title")}</p>
      <p className="max-w-md type-body text-muted-foreground">
        {version === null
          ? t("analysis.running.descriptionNoVersion")
          : t("analysis.running.description", { version })}
      </p>
      <ol
        aria-label={t("analysis.running.stepsLabel")}
        className="mt-2 flex w-full max-w-sm flex-col gap-2 text-left"
      >
        {steps.map((label, index) => (
          <RunningStep
            done={index < active}
            current={index === active}
            key={label}
            label={label}
            t={t}
          />
        ))}
      </ol>
      <p className="type-caption text-muted-foreground">
        {t("analysis.running.closeNote")}
      </p>
    </div>
  );
}

function FailedState({
  analysis,
  analyzeAction,
  analyzePending,
  roleId,
  t,
  threadId,
}: Readonly<{
  analysis: SourcingAnalysisView;
  analyzeAction: (formData: FormData) => void;
  analyzePending: boolean;
  roleId: string;
  t: Translate;
  threadId: string;
}>) {
  return (
    <div className="flex flex-col items-start gap-3 px-6 py-6">
      <Alert role="alert" variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>
          <p className="font-medium">{t("analysis.failed.title")}</p>
          <p>{t(`analysis.failed.errors.${failureKey(analysis.errorCode)}`)}</p>
        </AlertDescription>
      </Alert>
      <form action={analyzeAction}>
        <input name="roleId" type="hidden" value={roleId} />
        <input name="threadId" type="hidden" value={threadId} />
        <Button
          className={touchTarget}
          disabled={analyzePending}
          type="submit"
          variant="outline"
        >
          <SparklesIcon aria-hidden="true" data-icon="inline-start" />
          {analyzePending
            ? t("analysis.failed.tryingAgain")
            : t("analysis.failed.tryAgain")}
        </Button>
      </form>
    </div>
  );
}

function VerdictBox({
  analysis,
  t,
}: Readonly<{ analysis: SourcingAnalysisView; t: Translate }>) {
  if (analysis.verdict === null || analysis.summary === null) return null;
  const aboutRight = analysis.verdict === "about_right";
  const facts = analysis.facts;
  return (
    <section
      aria-label={t("analysis.verdict.label")}
      className={cn(
        "flex flex-col gap-2 rounded-lg border p-4",
        aboutRight
          ? "border-success/30 bg-success/5"
          : "border-warning/30 bg-warning/5",
      )}
    >
      <p className="flex items-center gap-2 type-card-title">
        {aboutRight ? (
          <CircleCheckIcon aria-hidden="true" className="size-4 text-success" />
        ) : (
          <TriangleAlertIcon
            aria-hidden="true"
            className="size-4 text-warning"
          />
        )}
        {t(`analysis.verdict.${verdictKeys[analysis.verdict]}`)}
      </p>
      <p className="type-body">{analysis.summary}</p>
      {facts === null ? null : (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 type-caption text-muted-foreground">
          <li>
            {facts.poolSize === null
              ? t("analysis.facts.poolNotMeasured")
              : facts.totalCountRelation === null
                ? t("analysis.facts.pool", { count: facts.poolSize })
                : t("analysis.facts.poolAtLeast", { count: facts.poolSize })}
          </li>
          {facts.sampleSize === null ||
          facts.samplePassCount === null ? null : (
            <li>
              {t("analysis.facts.sample", {
                pass: facts.samplePassCount,
                sample: facts.sampleSize,
              })}
            </li>
          )}
          <li>
            {t("analysis.facts.requirements", {
              count: facts.requirementCount,
            })}
          </li>
        </ul>
      )}
    </section>
  );
}

function lineText(t: Translate, line: SourcingAnalysisChangeLineView): string {
  switch (line.subject) {
    case "requirement":
      return line.judged
        ? t("analysis.line.requirementJudged", { text: line.text })
        : t("analysis.line.requirement", { text: line.text });
    case "definition":
      return t("analysis.line.definition", { text: line.text });
    case "preference": {
      const text =
        line.signal === null ? line.text : t(`strategy.signals.${line.signal}`);
      return line.judged
        ? t("analysis.line.preferenceJudged", { text })
        : t("analysis.line.preference", { text });
    }
    case "pool": {
      const field =
        line.field === null ? "" : t(`strategy.fields.${line.field}`);
      return line.label === "remove" && line.mode === "exclude"
        ? t("analysis.line.poolExcluded", { field, values: line.text })
        : t("analysis.line.pool", { field, values: line.text });
    }
  }
}

function ChangeBox({
  lines,
  t,
}: Readonly<{
  lines: readonly SourcingAnalysisChangeLineView[];
  t: Translate;
}>) {
  if (lines.length === 0) return null;
  return (
    <ul
      aria-label={t("analysis.suggestion.changeLabel")}
      className="flex flex-col gap-1 rounded-md border bg-muted/40 px-3 py-2 type-body"
    >
      {lines.map((line) => (
        <li
          className="flex gap-2"
          key={`${line.label}|${line.subject}|${line.field ?? ""}|${line.text}`}
        >
          <span className="font-semibold whitespace-nowrap">
            {t(`analysis.line.label.${line.label}`)}
          </span>
          <span className="min-w-0 break-words">{lineText(t, line)}</span>
        </li>
      ))}
    </ul>
  );
}

function SuggestionCard({
  busyId,
  onBusy,
  roleId,
  suggestion,
  t,
  threadId,
}: Readonly<{
  busyId: string | null;
  onBusy: (id: string | null) => void;
  roleId: string;
  suggestion: SourcingAnalysisSuggestionView;
  t: Translate;
  threadId: string;
}>) {
  // Which action ran last decides whose refusal the card shows: a refused
  // Apply stops being the card's news once a Dismiss or Undo succeeds, and the
  // other way round.
  const [lastAction, setLastAction] = useState<"apply" | "status" | null>(null);
  const [applyState, applyAction, applyPending] = useActionState<
    SourcingAnalysisSuggestionActionState,
    FormData
  >((previousState, formData) => {
    setLastAction("apply");
    return applySourcingAnalysisSuggestionAction(previousState, formData);
  }, idleSourcingAnalysisSuggestionActionState);
  const [statusState, statusAction, statusPending] = useActionState<
    SourcingAnalysisSuggestionActionState,
    FormData
  >((previousState, formData) => {
    setLastAction("status");
    return setSourcingAnalysisSuggestionStatusAction(previousState, formData);
  }, idleSourcingAnalysisSuggestionActionState);
  const pending = applyPending || statusPending;
  useSourcingPollHold(pending);
  useEffect(() => {
    onBusy(pending ? suggestion.id : null);
  }, [onBusy, pending, suggestion.id]);

  // The newest action's own success shows at once; the page read that follows
  // it carries the same status, so the two agree from then on.
  const status: SourcingAnalysisSuggestionView["status"] =
    applyState.status === "success"
      ? "applied"
      : statusState.status === "success"
        ? statusState.result === "dismissed"
          ? "dismissed"
          : "pending"
        : suggestion.status;
  const appliedVersion =
    applyState.status === "success" && applyState.result === "applied"
      ? applyState.versionNumber
      : suggestion.appliedVersionNumber;
  const lastState =
    lastAction === "apply"
      ? applyState
      : lastAction === "status"
        ? statusState
        : null;
  const error = lastState?.status === "error" ? lastState : null;
  const otherBusy = busyId !== null && busyId !== suggestion.id;
  const errorId = `${suggestion.id}-error`;

  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-lg border p-4",
        status === "applied" && "border-success/40 bg-success/5",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge variant="secondary">
          {t(`analysis.kind.${kindKeys[suggestion.kind]}`)}
        </Badge>
        <span className="type-caption text-muted-foreground">
          {t(`analysis.impact.${impactKeys[suggestion.impact]}`)}
        </span>
      </div>
      <h4 className="type-card-title">
        {t("analysis.suggestion.heading", {
          ordinal: suggestion.ordinal,
          title: suggestion.title,
        })}
      </h4>
      {status === "dismissed" ? null : (
        <>
          <p className="type-body">{suggestion.why}</p>
          <ChangeBox lines={suggestion.changeLines} t={t} />
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {status === "pending" ? (
          <>
            <form action={applyAction}>
              <input name="roleId" type="hidden" value={roleId} />
              <input name="threadId" type="hidden" value={threadId} />
              <input name="suggestionId" type="hidden" value={suggestion.id} />
              <Button
                {...(error === null ? {} : { "aria-describedby": errorId })}
                className={touchTarget}
                disabled={pending || otherBusy}
                type="submit"
              >
                <CheckIcon aria-hidden="true" data-icon="inline-start" />
                {applyPending
                  ? t("analysis.suggestion.applying")
                  : t("analysis.suggestion.apply")}
              </Button>
            </form>
            <form action={statusAction}>
              <input name="roleId" type="hidden" value={roleId} />
              <input name="threadId" type="hidden" value={threadId} />
              <input name="suggestionId" type="hidden" value={suggestion.id} />
              <input name="status" type="hidden" value="dismissed" />
              <Button
                className={touchTarget}
                disabled={pending || otherBusy}
                type="submit"
                variant="outline"
              >
                {statusPending
                  ? t("analysis.suggestion.dismissing")
                  : t("analysis.suggestion.dismiss")}
              </Button>
            </form>
          </>
        ) : null}
        {status === "applied" ? (
          <p
            className="flex items-center gap-1.5 font-medium text-success"
            role="status"
          >
            <CheckIcon aria-hidden="true" className="size-4" />
            {appliedVersion === null
              ? t("analysis.suggestion.appliedNoVersion")
              : t("analysis.suggestion.applied", { version: appliedVersion })}
          </p>
        ) : null}
        {status === "dismissed" ? (
          <>
            <span className="type-body text-muted-foreground">
              {t("analysis.suggestion.dismissed")}
            </span>
            <form action={statusAction}>
              <input name="roleId" type="hidden" value={roleId} />
              <input name="threadId" type="hidden" value={threadId} />
              <input name="suggestionId" type="hidden" value={suggestion.id} />
              <input name="status" type="hidden" value="pending" />
              <Button
                className={touchTarget}
                disabled={pending || otherBusy}
                size="sm"
                type="submit"
                variant="link"
              >
                {statusPending
                  ? t("analysis.suggestion.undoing")
                  : t("analysis.suggestion.undo")}
              </Button>
            </form>
          </>
        ) : null}
      </div>
      {error === null ? null : (
        <Alert id={errorId} role="alert" variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertDescription>
            {t(`analysis.suggestion.errors.${suggestionErrorKeys[error.code]}`)}
          </AlertDescription>
        </Alert>
      )}
    </li>
  );
}

function ResultsState({
  analysis,
  busyId,
  onBusy,
  roleId,
  t,
  threadId,
}: Readonly<{
  analysis: SourcingAnalysisView;
  busyId: string | null;
  onBusy: (id: string | null) => void;
  roleId: string;
  t: Translate;
  threadId: string;
}>) {
  const total = analysis.suggestions.length;
  const reviewed = analysis.suggestions.filter(
    (suggestion) => suggestion.status !== "pending",
  ).length;
  return (
    <div className="flex flex-col gap-4 px-6 py-5">
      <VerdictBox analysis={analysis} t={t} />
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="type-card-title">{t("analysis.suggestions.title")}</h3>
        {total === 0 ? null : (
          <span className="type-caption text-muted-foreground">
            {t("analysis.suggestions.progress", {
              applied: analysis.appliedCount,
              reviewed,
              total,
            })}
          </span>
        )}
      </div>
      {total === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-center type-body text-muted-foreground">
          {t("analysis.suggestions.none")}
        </p>
      ) : (
        <ol className="flex flex-col gap-3">
          {analysis.suggestions.map((suggestion) => (
            <SuggestionCard
              busyId={busyId}
              key={suggestion.id}
              onBusy={onBusy}
              roleId={roleId}
              suggestion={suggestion}
              t={t}
              threadId={threadId}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * PRO-467. The strategy analysis dialog. Controlled by the action footer,
 * which owns the Analyze button and the poll that refreshes this dialog as the
 * analysis runs. Three states: running, results with one card per suggestion,
 * and failed with a retry. Apply and Dismiss are per card; there is no
 * "apply all". On a phone it is a bottom sheet whose body scrolls inside it.
 */
export function SourcingAnalysisDialog({
  analysis,
  analyzeAction,
  analyzePending,
  busyId,
  finalFocus,
  onBusy,
  onOpenChange,
  open,
  roleId,
  roleTitle,
  threadId,
}: Readonly<{
  analysis: SourcingAnalysisView;
  analyzeAction: (formData: FormData) => void;
  analyzePending: boolean;
  busyId: string | null;
  /** The Analyze button, which takes focus back when the dialog closes. */
  finalFocus: React.RefObject<HTMLElement | null>;
  onBusy: (id: string | null) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  roleId: string;
  roleTitle: string;
  threadId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const version = analysis.baseVersionNumber;
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        className={cn(
          "flex max-h-[calc(100svh-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl",
          "max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none",
        )}
        closeLabel={t("analysis.dialog.closeLabel")}
        finalFocus={finalFocus}
      >
        <DialogHeader className="border-b px-6 py-4 pr-14">
          <DialogTitle>{t("analysis.dialog.title")}</DialogTitle>
          <DialogDescription>
            {version === null
              ? roleTitle
              : t("analysis.dialog.subtitle", { role: roleTitle, version })}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {analysis.status === "running" ? (
            <RunningState analysis={analysis} t={t} version={version} />
          ) : analysis.status === "failed" ? (
            <FailedState
              analysis={analysis}
              analyzeAction={analyzeAction}
              analyzePending={analyzePending}
              roleId={roleId}
              t={t}
              threadId={threadId}
            />
          ) : (
            <ResultsState
              analysis={analysis}
              busyId={busyId}
              onBusy={onBusy}
              roleId={roleId}
              t={t}
              threadId={threadId}
            />
          )}
        </div>
        <DialogFooter className="m-0 flex-row flex-wrap items-center justify-between rounded-none">
          <p className="max-w-md type-caption text-muted-foreground">
            {t("analysis.dialog.footerNote")}
          </p>
          <Button
            className={cn(touchTarget, "ml-auto")}
            onClick={() => onOpenChange(false)}
            variant="outline"
          >
            {t("analysis.dialog.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
