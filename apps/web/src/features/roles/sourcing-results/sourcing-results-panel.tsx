"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";

import {
  AlertCircleIcon,
  CheckCircle2Icon,
  Clock3Icon,
  EyeIcon,
  ScanSearchIcon,
  ShieldAlertIcon,
} from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";

import { candidateQuadrants } from "@provena/contracts/browser";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { SourcingEnrichmentDialog } from "@/features/roles/sourcing-results/sourcing-enrichment-dialog";
import {
  SourcingEnrichedEvidence,
  SourcingEnrichmentStatus,
  SourcingEvidenceStageBadge,
} from "@/features/roles/sourcing-results/sourcing-enrichment-evidence";
import { SourcingQuadrantBadge } from "@/features/roles/sourcing-results/sourcing-quadrant-badge";
import { SourcingReceptivityChips } from "@/features/roles/sourcing-results/sourcing-receptivity-chips";
import { confirmRecentContactOverrideAction } from "@/features/roles/sourcing-results/sourcing-results-actions";
import { SourcingResultsSortNav } from "@/features/roles/sourcing-results/sourcing-results-sort";
import { SourcingResultsSummaryCard } from "@/features/roles/sourcing-results/sourcing-results-summary";
import {
  idleSourcingOverrideActionState,
  type SourcingOverrideActionErrorCode,
  type SourcingIdentityConflictView,
  type SourcingSurfaceResultView,
  type SourcingResultsPanelState,
} from "@/features/roles/sourcing-results/sourcing-results-state";

export function normalizedOverrideReason(value: string): string | null {
  const normalized = value.normalize("NFC").trim();
  return normalized.length >= 1 && normalized.length <= 2_000
    ? normalized
    : null;
}

function actionErrorKey(code: SourcingOverrideActionErrorCode) {
  const keys = {
    active_run: "activeRun",
    budget_unavailable: "budgetUnavailable",
    conflict: "conflict",
    forbidden: "forbidden",
    inactive: "inactive",
    invalid: "invalid",
    not_latest: "notLatest",
    not_found: "notFound",
    suppressed: "suppressed",
    unavailable: "unavailable",
  } as const;
  return keys[code];
}

const evaluationWorkStatusMessageKeys = Object.freeze({
  awaiting_prompt: "awaitingPrompt",
  cancelled: "cancelled",
  failed: "failed",
  pending: "pending",
  processing: "processing",
  succeeded: "succeeded",
} as const);

function exclusionKey(result: SourcingSurfaceResultView) {
  return result.exclusionReason === null
    ? "identity_conflict"
    : result.exclusionReason;
}

function ResultStatus({
  result,
}: Readonly<{ result: SourcingSurfaceResultView }>) {
  const t = useTranslations("Product.Role.sourcing.surface");
  if (result.currentSuppressed) {
    return <Badge variant="destructive">{t("status.suppressedNow")}</Badge>;
  }
  if (result.currentReviewability === "reviewable") {
    return <Badge variant="success">{t("status.reviewable")}</Badge>;
  }
  return <Badge variant="warning">{t("status.notReviewable")}</Badge>;
}

function ResultEvidence({
  result,
}: Readonly<{ result: SourcingSurfaceResultView }>) {
  const t = useTranslations("Product.Role.sourcing.surface");
  const format = useFormatter();
  const contact = result.recentContact;
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="text-muted-foreground">
        {result.exclusionReason === null
          ? t("evidence.eligible")
          : t(`exclusions.${exclusionKey(result)}`)}
      </p>
      {contact === null ? null : (
        <dl className="grid gap-1 rounded-md border bg-muted/30 p-3 sm:grid-cols-[max-content_1fr]">
          <dt className="font-medium">{t("evidence.contactKind")}</dt>
          <dd>{t(`channels.${contact.channel}`)}</dd>
          <dt className="font-medium">{t("evidence.sentAt")}</dt>
          <dd>{format.dateTime(new Date(contact.sentAt), "shortDateTime")}</dd>
          <dt className="font-medium">{t("evidence.otherRole")}</dt>
          <dd>{t("evidence.otherRoleRecorded")}</dd>
        </dl>
      )}
      {contact === null ? null : (
        <p className="type-caption text-muted-foreground">
          {t("evidence.checkedAt", {
            date: format.dateTime(new Date(contact.checkedAt), "shortDateTime"),
          })}
        </p>
      )}
      {result.currentSuppressed &&
      result.exclusionReason !== "company_suppressed" ? (
        <Alert role="status" variant="warning">
          <ShieldAlertIcon aria-hidden="true" />
          <AlertTitle>{t("laterSuppression.title")}</AlertTitle>
          <AlertDescription>
            {t("laterSuppression.description")}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function EvaluationSummary({
  result,
}: Readonly<{ result: SourcingSurfaceResultView }>) {
  const t = useTranslations("Product.Role.sourcing.surface");
  const evaluation = result.evaluation;
  if (evaluation.outcome === "not_applicable") return null;
  if (!("tier" in evaluation)) {
    return (
      <div className="rounded-md border bg-muted/30 p-3 text-sm">
        <p className="font-medium">{t(`evaluation.${evaluation.outcome}`)}</p>
        {evaluation.outcome === "failed" &&
        evaluation.failureCode === "input_too_large" ? (
          <p className="text-muted-foreground">
            {t("evaluation.inputTooLarge")}
          </p>
        ) : null}
        <p className="type-caption text-muted-foreground">
          {t("evaluation.work", {
            generation: evaluation.workGeneration,
            status: t(
              `evaluation.workStatuses.${evaluationWorkStatusMessageKeys[evaluation.workStatus]}`,
            ),
          })}
        </p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-md border bg-muted/30 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={evaluation.tier === 1 ? "success" : "secondary"}>
          {t("evaluation.tier", { tier: evaluation.tier })}
        </Badge>
        <SourcingEvidenceStageBadge evaluation={evaluation} />
        <span className="font-medium">
          {t("evaluation.score", { score: evaluation.score })}
        </span>
        {evaluation.hasLimitedEvidence ? (
          <Badge variant="warning">{t("evaluation.limited")}</Badge>
        ) : null}
        {evaluation.manualReviewRequired ? (
          <Badge variant="warning">{t("evaluation.manual")}</Badge>
        ) : null}
        {evaluation.needsEnrichedEvidence === true ? (
          <Badge variant="info">
            <ScanSearchIcon aria-hidden="true" data-icon="inline-start" />
            {t("receptivity.needsEnrichedEvidence")}
          </Badge>
        ) : null}
      </div>
      <p>{evaluation.rankingReason}</p>
    </div>
  );
}

function ResultReceptivity({
  result,
}: Readonly<{ result: SourcingSurfaceResultView }>) {
  const t = useTranslations("Product.Role.sourcing.surface.receptivity");
  if (result.immutableEligibility !== "eligible") return null;
  return (
    <div
      className="flex flex-col gap-2 rounded-md border p-3"
      data-slot="sourcing-result-receptivity"
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="type-label">{t("title")}</p>
        <SourcingQuadrantBadge quadrant={result.quadrant} />
        {result.retrievalFit === null ? null : (
          <Badge
            data-slot="sourcing-result-retrieval-fit"
            title={t("retrievalFit.description")}
            variant="outline"
          >
            {t(`retrievalFit.${result.retrievalFit}`)}
          </Badge>
        )}
      </div>
      {result.signals === null ? (
        <p className="type-caption text-muted-foreground">{t("pending")}</p>
      ) : (
        <SourcingReceptivityChips signals={result.signals} />
      )}
    </div>
  );
}

function IdentityConflictCard({
  conflict,
}: Readonly<{ conflict: SourcingIdentityConflictView }>) {
  const t = useTranslations("Product.Role.sourcing.surface");
  const position = conflict.providerOrdinal + 1;
  return (
    <li>
      <article className="flex flex-col gap-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-semibold">
              {conflict.displayName ?? t("identityConflict.unnamed")}
            </h3>
            <p className="type-caption text-muted-foreground">
              {t("identityConflict.providerPosition", { position })}
            </p>
          </div>
          <Badge variant="warning">{t("status.notReviewable")}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {t("exclusions.identity_conflict")}
        </p>
      </article>
    </li>
  );
}

function RecentContactOverrideDialog({
  idempotencyKey,
  onCancel,
  onSuccess,
  result,
}: Readonly<{
  idempotencyKey: string;
  onCancel: () => void;
  onSuccess: () => void;
  result: SourcingSurfaceResultView;
}>) {
  const t = useTranslations("Product.Role.sourcing.surface.override");
  const feedbackRef = useRef<HTMLDivElement>(null);
  const successHandledRef = useRef(false);
  const reasonId = useId();
  const reasonHelpId = `${reasonId}-help`;
  const reasonErrorId = `${reasonId}-error`;
  const [reason, setReason] = useState("");
  const [state, action, pending] = useActionState(
    confirmRecentContactOverrideAction,
    idleSourcingOverrideActionState,
  );
  const binding = result.override;
  const normalizedReason = normalizedOverrideReason(reason);

  // confirmRecentContactOverrideAction revalidates the Sourcing route, so its
  // response already commits the refreshed results. Refreshing again would
  // render the page twice and hold the Member's next mutation behind it.
  useEffect(() => {
    if (state.status === "error") feedbackRef.current?.focus();
    if (state.status === "success" && !successHandledRef.current) {
      successHandledRef.current = true;
      onSuccess();
    }
  }, [onSuccess, state]);

  if (binding === null || result.recentContact === null) return null;

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open && !pending) onCancel();
      }}
      open
    >
      <DialogContent
        closeDisabled={pending}
        closeLabel={t("close")}
        className="sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>{t("title", { name: result.displayName })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form action={action} className="flex flex-col gap-4">
          <input name="roleId" type="hidden" value={result.roleId} />
          <input name="companyId" type="hidden" value={result.companyId} />
          <input name="runId" type="hidden" value={result.runId} />
          <input name="resultId" type="hidden" value={result.resultId} />
          <input name="personId" type="hidden" value={result.personId} />
          <input
            name="contactSafetyCheckId"
            type="hidden"
            value={binding.contactSafetyCheckId}
          />
          <input
            name="recentMessageId"
            type="hidden"
            value={binding.recentMessageId}
          />
          <input
            name="expectedStateToken"
            type="hidden"
            value={binding.expectedStateToken}
          />
          <input name="idempotencyKey" type="hidden" value={idempotencyKey} />

          <Alert role="note" variant="warning">
            <Clock3Icon aria-hidden="true" />
            <AlertTitle>{t("evidenceTitle")}</AlertTitle>
            <AlertDescription>{t("evidenceDescription")}</AlertDescription>
          </Alert>

          <Field data-invalid={normalizedReason === null}>
            <FieldLabel htmlFor={reasonId}>{t("reasonLabel")}</FieldLabel>
            <Textarea
              aria-describedby={`${reasonHelpId}${
                normalizedReason === null ? ` ${reasonErrorId}` : ""
              }`}
              aria-invalid={normalizedReason === null}
              autoComplete="off"
              id={reasonId}
              maxLength={2_000}
              name="reason"
              onChange={(event) => setReason(event.target.value)}
              required
              value={reason}
            />
            <FieldDescription id={reasonHelpId}>
              {t("reasonHelp")}
            </FieldDescription>
            {normalizedReason === null ? (
              <p className="type-caption text-destructive" id={reasonErrorId}>
                {t("reasonError")}
              </p>
            ) : null}
          </Field>

          {state.status === "error" ? (
            <Alert
              aria-live="assertive"
              ref={feedbackRef}
              tabIndex={-1}
              variant="destructive"
            >
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>{t("failureTitle")}</AlertTitle>
              <AlertDescription>
                {t(`errors.${actionErrorKey(state.code)}`)}
              </AlertDescription>
            </Alert>
          ) : null}

          <DialogFooter>
            <DialogClose
              render={
                <Button disabled={pending} type="button" variant="outline" />
              }
            >
              {t("cancel")}
            </DialogClose>
            <Button
              disabled={normalizedReason === null || pending}
              type="submit"
            >
              <CheckCircle2Icon aria-hidden="true" />
              {pending ? t("confirming") : t("confirm")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResultCard({
  idempotencyKey,
  result,
}: Readonly<{
  idempotencyKey: string | undefined;
  result: SourcingSurfaceResultView;
}>) {
  const t = useTranslations("Product.Role.sourcing.surface");
  const launcherRef = useRef<HTMLButtonElement>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const closeOverride = () => {
    setOverrideOpen(false);
    requestAnimationFrame(() => launcherRef.current?.focus());
  };
  const completeOverride = () => {
    setOverrideOpen(false);
    requestAnimationFrame(() =>
      document.getElementById("sourcing-live-results-title")?.focus(),
    );
  };
  const enrichmentLauncherRef = useRef<HTMLButtonElement>(null);
  const [enrichmentOpen, setEnrichmentOpen] = useState(false);
  const closeEnrichment = () => {
    setEnrichmentOpen(false);
    requestAnimationFrame(() => enrichmentLauncherRef.current?.focus());
  };
  const completeEnrichment = () => {
    setEnrichmentOpen(false);
    requestAnimationFrame(() =>
      document.getElementById("sourcing-live-results-title")?.focus(),
    );
  };
  const enrichmentRequest = result.enrichment?.request ?? null;
  const canEnrich =
    !result.currentSuppressed &&
    result.immutableEligibility === "eligible" &&
    enrichmentRequest !== null &&
    idempotencyKey !== undefined;
  const canOverride =
    !result.currentSuppressed &&
    result.exclusionReason === "recent_contact_other_role" &&
    result.override !== null &&
    idempotencyKey !== undefined;

  return (
    <li>
      <article className="flex flex-col gap-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-semibold">{result.displayName}</h3>
            {result.currentTitle === null &&
            result.currentCompany === null ? null : (
              <p className="text-sm text-muted-foreground">
                {result.currentCompany === null
                  ? result.currentTitle
                  : t("profile.currentRole", {
                      company: result.currentCompany,
                      title:
                        result.currentTitle ?? t("profile.titleUnavailable"),
                    })}
              </p>
            )}
            {result.headline === null ? null : (
              <p className="mt-1 text-sm">{result.headline}</p>
            )}
            {result.location === null ? null : (
              <p className="type-caption text-muted-foreground">
                {result.location}
              </p>
            )}
          </div>
          <ResultStatus result={result} />
        </div>

        <ResultEvidence result={result} />
        <EvaluationSummary result={result} />
        <ResultReceptivity result={result} />
        <SourcingEnrichmentStatus enrichment={result.enrichment} />
        <SourcingEnrichedEvidence
          enrichment={result.enrichment}
          headingLevel={4}
          idPrefix={`result-${result.resultId}`}
        />

        {canEnrich ? (
          <div className="flex justify-end">
            <Button
              onClick={() => setEnrichmentOpen(true)}
              ref={enrichmentLauncherRef}
              type="button"
              variant="outline"
            >
              {enrichmentRequest.generation === 2
                ? t("enrichment.openReplacement")
                : t("enrichment.open")}
            </Button>
          </div>
        ) : null}

        {canOverride ? (
          <div className="flex justify-end">
            <Button
              onClick={() => setOverrideOpen(true)}
              ref={launcherRef}
              type="button"
              variant="outline"
            >
              {t("override.open")}
            </Button>
          </div>
        ) : result.exclusionReason === "recent_contact_other_role" ? (
          <p className="type-caption text-muted-foreground">
            {result.currentSuppressed
              ? t("override.blockedBySuppression")
              : t("override.readOnly")}
          </p>
        ) : null}
      </article>
      {enrichmentOpen && canEnrich ? (
        <SourcingEnrichmentDialog
          idempotencyKey={idempotencyKey}
          onCancel={closeEnrichment}
          onSuccess={completeEnrichment}
          result={result}
        />
      ) : null}
      {overrideOpen && canOverride ? (
        <RecentContactOverrideDialog
          idempotencyKey={idempotencyKey}
          onCancel={closeOverride}
          onSuccess={completeOverride}
          result={result}
        />
      ) : null}
    </li>
  );
}

export function SourcingResultsPanelSkeleton() {
  const t = useTranslations("Product.Role.sourcing.surface");
  return (
    <Card aria-busy="true" aria-label={t("loading")}>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">
        <Skeleton className="h-36" />
        <Skeleton className="h-36" />
      </CardContent>
    </Card>
  );
}

export function SourcingSelectionNotFound({
  roleId,
}: Readonly<{ roleId: string }>) {
  const t = useTranslations("Product.Role.sourcing.surface");
  return (
    <Card data-slot="sourcing-results-not-found">
      <CardHeader>
        <CardTitle>{t("selectionNotFound.title")}</CardTitle>
        <CardDescription>{t("selectionNotFound.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <Link
          className={buttonVariants({ variant: "outline" })}
          href={`/roles/${roleId}/sourcing`}
        >
          {t("selectionNotFound.latest")}
        </Link>
      </CardContent>
    </Card>
  );
}

export function SourcingResultsPanel({
  idempotencyKeys,
  state,
}: Readonly<{
  idempotencyKeys: Readonly<Record<string, string>>;
  state: SourcingResultsPanelState;
}>) {
  const t = useTranslations("Product.Role.sourcing.surface");
  const format = useFormatter();
  const run = state.run;
  const progress = state.progress;
  const limited = state.results.filter(
    (result) =>
      result.evaluation.outcome === "available" &&
      (result.evaluation.hasLimitedEvidence ||
        result.evaluation.manualReviewRequired),
  );
  const tierThree = state.results.filter(
    (result) =>
      result.evaluation.outcome === "available" &&
      result.evaluation.tier === 3 &&
      !result.evaluation.hasLimitedEvidence &&
      !result.evaluation.manualReviewRequired,
  );
  const primary = state.results.filter(
    (result) => !limited.includes(result) && !tierThree.includes(result),
  );
  const sortQuery = state.sort === "fit" ? "" : `&resultsSort=${state.sort}`;
  const pageHref = (page: number) =>
    `/roles/${state.roleId}/sourcing?runId=${run?.id ?? ""}&resultsPage=${page}${sortQuery}` as Route;
  const resultCards = (results: readonly SourcingSurfaceResultView[]) =>
    results.map((result) => (
      <ResultCard
        idempotencyKey={idempotencyKeys[result.resultId]}
        key={result.resultId}
        result={result}
      />
    ));
  return (
    <Card
      aria-labelledby="sourcing-live-results-title"
      data-slot="sourcing-results-panel"
    >
      <CardHeader>
        <CardTitle>
          <h2 id="sourcing-live-results-title" tabIndex={-1}>
            {t("title")}
          </h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
        <CardAction>
          {run === null ? null : (
            <Badge variant="secondary">
              {t("run", { number: run.number })}
            </Badge>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {run === null ? (
          <div className="rounded-lg border border-dashed p-4">
            <p className="font-medium">{t("empty.title")}</p>
            <p className="text-sm text-muted-foreground">
              {t("empty.description")}
            </p>
          </div>
        ) : (
          <>
            <div className="grid gap-3 rounded-lg border p-4 lg:grid-cols-3">
              <div>
                <p className="type-label">{t("metadata.request")}</p>
                <p className="text-sm">
                  {t("metadata.requestValue", {
                    date: format.dateTime(
                      new Date(run.createdAt),
                      "shortDateTime",
                    ),
                    requested: run.requestedBatchSize,
                    source: t(`sources.${run.source}`),
                  })}
                </p>
              </div>
              <div>
                <p className="type-label">{t("metadata.completion")}</p>
                <p className="text-sm">
                  {t("metadata.completionValue", {
                    revision: run.completionRevision,
                    status: t(`statuses.${run.status}`),
                  })}
                </p>
              </div>
              <div>
                <p className="type-label">{t("metadata.provenance")}</p>
                <p className="text-sm">
                  {t("metadata.provenanceValue", {
                    company: run.provenance.companyBrainCurrent
                      ? t("provenance.current")
                      : t("provenance.historical"),
                    role: run.provenance.roleBrainCurrent
                      ? t("provenance.current")
                      : t("provenance.historical"),
                    strategy: run.provenance.strategyCurrent
                      ? t("provenance.current")
                      : t("provenance.historical"),
                  })}
                </p>
              </div>
            </div>

            {state.hardExclusions?.status === "loaded" &&
            state.hardExclusions.manualConfirmationRequired ? (
              <Alert variant="warning">
                <ShieldAlertIcon aria-hidden="true" />
                <AlertTitle>{t("hardExclusions.title")}</AlertTitle>
                <AlertDescription>
                  <p>{t("hardExclusions.description")}</p>
                  <ul className="list-disc pl-5">
                    {state.hardExclusions.exclusions.map((exclusion) => (
                      <li key={exclusion.id}>
                        {t("hardExclusions.item", {
                          description: exclusion.description,
                          label: exclusion.label,
                        })}
                      </li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            ) : state.hardExclusions?.status === "unavailable" &&
              run.source !== "crust_search" ? (
              <Alert variant="warning">
                <ShieldAlertIcon aria-hidden="true" />
                <AlertTitle>{t("hardExclusions.unavailableTitle")}</AlertTitle>
                <AlertDescription>
                  {t("hardExclusions.unavailableDescription")}
                </AlertDescription>
              </Alert>
            ) : null}

            {progress === null ? (
              <Alert variant="warning">
                <AlertCircleIcon aria-hidden="true" />
                <AlertTitle>{t("totalsUnavailable.title")}</AlertTitle>
                <AlertDescription>
                  {t("totalsUnavailable.description")}
                </AlertDescription>
              </Alert>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border p-4" aria-live="polite">
                  <p className="font-medium">{t("totals.title")}</p>
                  <p className="text-sm text-muted-foreground">
                    {t("totals.results", {
                      eligible: progress.counts.eligible,
                      pending:
                        progress.counts.scoring.pending +
                        progress.counts.scoring.processing,
                      returned: progress.counts.returned,
                      scored: progress.counts.scoring.succeeded,
                    })}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t("totals.tiers", {
                      tier1: progress.counts.tier1,
                      tier2: progress.counts.tier2,
                      tier3: progress.counts.tier3,
                    })}
                  </p>
                </div>
                <div className="rounded-lg border p-4">
                  <p className="font-medium">{t("reviewability.title")}</p>
                  <p className="text-sm text-muted-foreground">
                    {t("reviewability.summary", {
                      historical: progress.counts.qualified,
                      reviewable: progress.currentReviewability.reviewable,
                      suppressed:
                        progress.currentReviewability.suppressedSinceCompletion,
                    })}
                  </p>
                  <p className="type-caption text-muted-foreground">
                    {t("reviewability.description")}
                  </p>
                </div>
                <div className="rounded-lg border p-4 md:col-span-2">
                  <p className="font-medium">{t("exclusionAudit.title")}</p>
                  <p className="text-sm text-muted-foreground">
                    {t("exclusionAudit.summary", {
                      duplicate: progress.counts.exclusions.duplicate,
                      identity: progress.counts.exclusions.identityConflict,
                      recent: progress.counts.exclusions.recentContact,
                      suppressed: progress.counts.exclusions.suppressed,
                      total: progress.counts.exclusions.total,
                    })}
                  </p>
                </div>
                <div className="rounded-lg border p-4 md:col-span-2">
                  <p className="font-medium">{t("cost.title")}</p>
                  <p className="text-sm text-muted-foreground">
                    {t("cost.summary", {
                      scoringActual: progress.cost.scoring.measuredMilliUsd,
                      scoringAuthorized:
                        progress.cost.scoring.authorizedMilliUsd,
                      searchActual: progress.cost.search.measuredMilliCredits,
                      searchAuthorized:
                        progress.cost.search.authorizedMilliCredits,
                    })}
                  </p>
                  {progress.cost.search.unknownMaximumMilliCredits > 0 ||
                  progress.cost.scoring.unknownMaximumMilliUsd > 0 ? (
                    <p className="type-caption text-muted-foreground">
                      {t("cost.unknown", {
                        scoring: progress.cost.scoring.unknownMaximumMilliUsd,
                        search: progress.cost.search.unknownMaximumMilliCredits,
                      })}
                    </p>
                  ) : null}
                </div>
              </div>
            )}

            {state.summary === null ? null : (
              <SourcingResultsSummaryCard summary={state.summary} />
            )}

            <SourcingResultsSortNav
              roleId={state.roleId}
              runId={run.id}
              sort={state.sort}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                {t("pageSummary", {
                  page: state.page.number,
                  pages: state.page.totalPages,
                  total: state.page.totalRows,
                })}
              </p>
              <Link
                className={buttonVariants()}
                href={`/roles/${state.roleId}/review?runId=${run.id}` as Route}
              >
                <EyeIcon aria-hidden="true" />
                {t("review")}
              </Link>
            </div>

            {state.results.length === 0 &&
            state.identityConflicts.length === 0 ? (
              <div className="rounded-lg border border-dashed p-4">
                <p className="font-medium">
                  {progress !== null && progress.counts.returned > 0
                    ? t("emptyBatch.title")
                    : run.status === "completed"
                      ? t("zeroMatches.title")
                      : t("pending.title")}
                </p>
                <p className="text-sm text-muted-foreground">
                  {progress !== null && progress.counts.returned > 0
                    ? t("emptyBatch.description")
                    : run.status === "completed"
                      ? t("zeroMatches.description")
                      : t("pending.description")}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-5">
                {state.sort === "receptivity" && state.results.length > 0 ? (
                  <section aria-labelledby="receptivity-results-title">
                    <h3
                      className="mb-3 font-semibold"
                      id="receptivity-results-title"
                    >
                      {t("sort.receptivityHeading", {
                        count: state.results.length,
                      })}
                    </h3>
                    <ul className="grid gap-3 lg:grid-cols-2">
                      {resultCards(state.results)}
                    </ul>
                  </section>
                ) : null}
                {state.sort === "quadrant"
                  ? candidateQuadrants.map((quadrant) => {
                      const members = state.results.filter(
                        (result) => result.quadrant === quadrant,
                      );
                      if (members.length === 0) return null;
                      return (
                        <section
                          aria-labelledby={`quadrant-${quadrant}-title`}
                          data-quadrant={quadrant}
                          data-slot="sourcing-results-quadrant-section"
                          key={quadrant}
                        >
                          <h3
                            className="mb-3 font-semibold"
                            id={`quadrant-${quadrant}-title`}
                          >
                            {t("quadrant.sectionHeading", {
                              count: members.length,
                              label: t(`quadrant.labels.${quadrant}`),
                            })}
                          </h3>
                          <ul className="grid gap-3 lg:grid-cols-2">
                            {resultCards(members)}
                          </ul>
                        </section>
                      );
                    })
                  : null}
                {state.sort !== "fit" || limited.length === 0 ? null : (
                  <section aria-labelledby="limited-evidence-title">
                    <h3
                      className="mb-2 font-semibold"
                      id="limited-evidence-title"
                    >
                      {t("groups.limited", { count: limited.length })}
                    </h3>
                    <p className="mb-3 text-sm text-muted-foreground">
                      {t("groups.limitedDescription")}
                    </p>
                    <ul className="grid gap-3 lg:grid-cols-2">
                      {limited.map((result) => (
                        <ResultCard
                          idempotencyKey={idempotencyKeys[result.resultId]}
                          key={result.resultId}
                          result={result}
                        />
                      ))}
                    </ul>
                  </section>
                )}
                {state.sort !== "fit" || primary.length === 0 ? null : (
                  <section aria-labelledby="ranked-results-title">
                    <h3
                      className="mb-3 font-semibold"
                      id="ranked-results-title"
                    >
                      {t("groups.ranked", { count: primary.length })}
                    </h3>
                    <ul className="grid gap-3 lg:grid-cols-2">
                      {primary.map((result) => (
                        <ResultCard
                          idempotencyKey={idempotencyKeys[result.resultId]}
                          key={result.resultId}
                          result={result}
                        />
                      ))}
                    </ul>
                  </section>
                )}
                {state.sort !== "fit" || tierThree.length === 0 ? null : (
                  <details className="rounded-lg border p-4">
                    <summary className="cursor-pointer font-semibold">
                      {t("groups.tierThree", { count: tierThree.length })}
                    </summary>
                    <ul className="mt-3 grid gap-3 lg:grid-cols-2">
                      {tierThree.map((result) => (
                        <ResultCard
                          idempotencyKey={idempotencyKeys[result.resultId]}
                          key={result.resultId}
                          result={result}
                        />
                      ))}
                    </ul>
                  </details>
                )}
                {state.identityConflicts.length === 0 ? null : (
                  <section aria-labelledby="identity-conflicts-title">
                    <h3
                      className="mb-3 font-semibold"
                      id="identity-conflicts-title"
                    >
                      {t("groups.identity", {
                        count: state.identityConflicts.length,
                      })}
                    </h3>
                    <ul className="grid gap-3 lg:grid-cols-2">
                      {state.identityConflicts.map((conflict) => (
                        <IdentityConflictCard
                          conflict={conflict}
                          key={conflict.id}
                        />
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}

            {state.page.totalPages > 1 ? (
              <nav
                aria-label={t("pagination.label")}
                className="flex items-center justify-between gap-3"
              >
                {state.page.number > 1 ? (
                  <Link
                    className={buttonVariants({ variant: "outline" })}
                    href={pageHref(state.page.number - 1)}
                  >
                    {t("pagination.previous")}
                  </Link>
                ) : (
                  <span />
                )}
                {state.page.number < state.page.totalPages ? (
                  <Link
                    className={buttonVariants({ variant: "outline" })}
                    href={pageHref(state.page.number + 1)}
                  >
                    {t("pagination.next")}
                  </Link>
                ) : null}
              </nav>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
