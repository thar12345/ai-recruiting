"use client";

import { useId, type Ref } from "react";

import Link from "next/link";
import type { Route } from "next";
import { ExternalLinkIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { SuppressedLabel } from "@/features/chat/components/suppressed-label";
import type {
  PackPanelRequirement,
  PackPanelResponse,
  PackPanelRow,
} from "@/features/chat/pack-panel-contract";
import {
  packPanelRowState,
  packRowInitials,
  shortOnLabels,
  verdictSummary,
} from "@/features/chat/pack-panel-view-model";
import { candidateCareerFigures } from "@provena/domain";
import {
  CandidateDecisionBadge,
  CandidateDecisionControls,
} from "@/features/roles/components/candidate-review/candidate-decision-controls";
import { useCandidateDecisionSaves } from "@/features/roles/components/candidate-review/candidate-decision-saves";
import { CandidateExperience } from "@/features/roles/components/candidate-review/candidate-profile-card";
import { RefreshableCandidateCompensation } from "@/features/roles/components/candidate-review/refreshable-candidate-compensation";
import type { SourcingCompensationBudgetView } from "@/features/roles/compensation-contract";
import {
  CandidateStatus,
  CandidateStatusIcon,
  ChecklistEvidenceList,
} from "@/features/roles/components/candidate-review/results-evidence";
import { useCriterionCorrections } from "@/features/roles/components/candidate-review/use-criterion-corrections";
import { useSourcingCardProfile } from "@/features/roles/components/candidate-review/use-sourcing-card-profile";
import {
  candidateStatus,
  decisionControlsShown,
  type SourcingResultsDecisionPresentation,
} from "@/features/roles/sourcing-results-view-model";

/** The key that moves on, which Skip shows beside its name. */
const skipKey = "J";

/**
 * One candidate of the pack, in full: who they are, how they stand against each
 * requirement with the evidence behind it, the correction control, their saved
 * experience, and Approve, Reject and Skip. It composes the Sourcing tab's own
 * evidence list, correction popover and decision controls, so a decision made
 * here carries the same reasons, corrections and fences. A suppressed person is
 * labelled and offered no decision; a decided one shows its decision and, where
 * the database allows it (PRO-527), a button that changes it to the other one,
 * through the same reasons. That button is a plain click: no key presses it.
 */
export function PackCandidateDetail({
  compensationPolicy,
  approveTriggerRef,
  asOfUtc,
  canDecide,
  onConfirm,
  onSkip,
  presentation,
  rejectTriggerRef,
  requirements,
  review,
  roleId,
  row,
  run,
  runId,
  suppressed,
  threadId,
}: Readonly<{
  compensationPolicy?: SourcingCompensationBudgetView | null;
  approveTriggerRef: Ref<HTMLButtonElement>;
  asOfUtc: string;
  /** False for an archived chat, or one whose turn the panel cannot name. */
  canDecide: boolean;
  onConfirm: (resultId: string) => void;
  onSkip: () => void;
  /** Where this row sits, stored with a decision; null where it is not decided. */
  presentation: SourcingResultsDecisionPresentation | null;
  rejectTriggerRef: Ref<HTMLButtonElement>;
  requirements: readonly PackPanelRequirement[];
  review: PackPanelResponse["review"];
  roleId: string;
  row: PackPanelRow;
  run: PackPanelResponse["run"];
  runId: string;
  suppressed: boolean;
  threadId: string;
}>) {
  const t = useTranslations("Product.Chat.packPanel");
  const headingId = useId();
  const sourcing = useTranslations("Product.Role.sourcing");
  const candidate = useTranslations("Product.Chat.toolResult");
  const format = useFormatter();
  const saves = useCandidateDecisionSaves();
  const corrections = useCriterionCorrections();
  const profile = useSourcingCardProfile({
    active: true,
    resultId: row.resultId,
    roleId,
    runId,
  });
  const labels = Object.fromEntries(
    requirements.map((requirement) => [requirement.id, requirement.label]),
  );
  const summary = verdictSummary(row);
  const short = shortOnLabels(row, requirements);
  const state = packPanelRowState(
    row,
    new Set(suppressed ? [row.resultId] : []),
    saves.decidedIds,
  );
  const decision = saves.decisionFor(row.resultId);
  const figures =
    profile.state.status === "loaded"
      ? candidateCareerFigures(
          profile.state.profile,
          new Date(`${asOfUtc}T00:00:00.000Z`),
        )
      : null;
  const status = candidateStatus(row, decision);
  const approvedId = row.review?.candidacyId ?? null;
  const decided = decision !== null || row.review?.decision != null;
  const controlsShown =
    canDecide &&
    presentation !== null &&
    state !== "suppressed" &&
    row.review !== null &&
    decisionControlsShown(review, row);
  const hint = (letter: string) => <Kbd aria-hidden="true">{letter}</Kbd>;
  const bandBadge =
    row.band === "match"
      ? ({ label: t("band.match"), variant: "success" } as const)
      : ({ label: t("band.nearMiss"), variant: "outline" } as const);

  return (
    <article
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-4 type-reading"
      data-result-id={row.resultId}
    >
      <header className="flex min-w-0 items-start gap-3">
        <Avatar size="lg">
          <AvatarImage
            alt=""
            referrerPolicy="no-referrer"
            src={row.photoUrl ?? undefined}
          />
          <AvatarFallback>{packRowInitials(row.fullName)}</AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              className="type-reading font-semibold break-words"
              id={headingId}
            >
              {row.fullName}
            </h3>
            {row.band === null ? null : (
              <Badge size="lg" variant={bandBadge.variant}>
                {bandBadge.label}
              </Badge>
            )}
            {suppressed ? <SuppressedLabel /> : null}
          </div>
          {row.currentTitle === null &&
          row.currentCompanyName === null ? null : (
            <p className="type-reading break-words text-muted-foreground">
              {row.currentTitle !== null && row.currentCompanyName !== null
                ? sourcing("components.cards.roleAtCompany", {
                    company: row.currentCompanyName,
                    title: row.currentTitle,
                  })
                : (row.currentTitle ?? row.currentCompanyName)}
            </p>
          )}
          <p className="flex flex-wrap gap-x-3 type-body text-muted-foreground">
            {row.location === null ? null : <span>{row.location}</span>}
            {figures === null || figures.yearsOfExperience === null ? null : (
              <span>
                {candidate("candidate.experience", {
                  count: figures.yearsOfExperience,
                })}
              </span>
            )}
            {figures === null || figures.monthsInCurrentRole === null ? null : (
              <span>
                {candidate("candidate.inRole", {
                  count: figures.monthsInCurrentRole,
                })}
              </span>
            )}
          </p>
          <p className="type-reading">
            {summary.notConfirmed === 0
              ? t("summary.met", { met: summary.met, total: summary.total })
              : t("summary.metNotConfirmed", {
                  met: summary.met,
                  notConfirmed: summary.notConfirmed,
                  total: summary.total,
                })}
          </p>
          {short.length === 0 ? null : (
            <p className="type-body break-words text-muted-foreground">
              {t("shortOn", { items: format.list(short) })}
            </p>
          )}
        </div>
      </header>

      <div
        aria-label={t("requirements")}
        className="flex flex-col gap-2"
        role="group"
      >
        <ChecklistEvidenceList
          corrections={corrections.forRow(row)}
          requirementLabels={labels}
          row={row}
          runStatus={run.status}
          t={sourcing}
        />
      </div>

      {state === "suppressed" ? (
        <Alert role="status" variant="warning">
          <AlertDescription>
            {decided ? t("suppressed.decided") : t("suppressed.undecided")}
          </AlertDescription>
        </Alert>
      ) : null}

      {state === "suppressed" ? null : (
        <RefreshableCandidateCompensation
          disabled={saves.anyPending}
          resultId={row.resultId}
          roleId={roleId}
          source="regular"
          value={row.compensation}
          budget={compensationPolicy ?? null}
        />
      )}

      <section className="flex flex-col gap-2">
        {decision !== null && state === "suppressed" ? (
          <CandidateDecisionBadge decision={decision} />
        ) : null}
        {controlsShown && presentation !== null && row.review !== null ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-start gap-2">
              <div className="min-w-0 flex-1">
                <CandidateDecisionControls
                  approveHint={hint("A")}
                  approveTriggerRef={approveTriggerRef}
                  corrections={
                    row.review.decisionRow === null
                      ? corrections.draftsOf(row)
                      : []
                  }
                  decisionSwitch={row.decisionSwitch}
                  onConfirm={onConfirm}
                  presentation={presentation}
                  reasons={review.rejectionReasons}
                  rejectHint={hint("R")}
                  rejectTriggerRef={rejectTriggerRef}
                  roleId={roleId}
                  row={row.review}
                  runId={runId}
                />
              </div>
              {state === "reviewable" && decision === null ? (
                <Button
                  onClick={onSkip}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {t("skip")}
                  {hint(skipKey)}
                </Button>
              ) : null}
            </div>
          </div>
        ) : state !== "suppressed" ? (
          <p className="flex items-start gap-2 type-reading">
            <span className="mt-1">
              <CandidateStatusIcon scoring={false} status={status} />
            </span>
            <span className="min-w-0 break-words">
              <CandidateStatus
                fullyScored={row.fullyScored}
                runStatus={run.status}
                status={status}
                t={sourcing}
                threadId={threadId}
              />
            </span>
          </p>
        ) : null}
      </section>

      <div
        aria-label={t("experience")}
        className="flex flex-col gap-2"
        role="group"
      >
        {profile.state.status === "loading" ? (
          <div aria-busy="true" className="flex flex-col gap-2" role="status">
            <span className="sr-only">{t("loading")}</span>
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ) : profile.state.status === "loaded" ? (
          <CandidateExperience
            asOfUtc={asOfUtc}
            headingLevel="h4"
            profile={profile.state.profile}
            typography="reading"
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="type-body text-muted-foreground">
              {t("profileUnavailable")}
            </p>
            {profile.state.status === "unavailable" ? (
              <Button
                onClick={profile.retry}
                size="sm"
                type="button"
                variant="outline"
              >
                {t("profileRetry")}
              </Button>
            ) : null}
          </div>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-2">
        {row.linkedinUrl === null ? null : (
          <a
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href={row.linkedinUrl}
            rel="noreferrer"
            target="_blank"
          >
            <ExternalLinkIcon aria-hidden="true" data-icon="inline-start" />
            {t("fullProfile.linkedin")}
            <span className="sr-only"> {t("fullProfile.newTab")}</span>
          </a>
        )}
        {decided &&
        approvedId !== null &&
        row.review?.reviewDisposition === "approved" ? (
          <Link
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href={
              `/roles/${roleId}/candidates?candidate=${approvedId}` as Route
            }
          >
            {t("fullProfile.candidate")}
          </Link>
        ) : null}
      </footer>
    </article>
  );
}
