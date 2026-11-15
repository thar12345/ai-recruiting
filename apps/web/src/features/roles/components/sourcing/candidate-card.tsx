"use client";

import { useId, useRef, useState } from "react";

import { ChevronDownIcon, ExternalLinkIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { buttonVariants, Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Skeleton } from "@/components/ui/skeleton";
import { personInitials } from "@/features/roles/candidate-card-view-model";
import {
  candidateStatus,
  decisionControlsShown,
  type SourcingResultsDecisionPresentation,
  type SourcingResultsReviewRunView,
  type SourcingResultsRowView,
  type SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { cn } from "@/lib/utils";

import { CandidateDecisionControls } from "@/features/roles/components/candidate-review/candidate-decision-controls";
import { useCandidateDecisionSaves } from "@/features/roles/components/candidate-review/candidate-decision-saves";
import {
  CandidateEducation,
  CandidateExperience,
} from "@/features/roles/components/candidate-review/candidate-profile-card";
import {
  useCriterionCorrections,
  type RowCriterionCorrections,
} from "@/features/roles/components/candidate-review/use-criterion-corrections";
import {
  CandidateStatus,
  CandidateStatusIcon,
  ChecklistEvidenceList,
  matchOrScoreColumnKey,
  matchText,
  reasonText,
  shortfallReadings,
  statusIsScoring,
  tenureText,
  tierText,
  trajectoryText,
  type Translate,
  unconfirmedLabels,
} from "@/features/roles/components/candidate-review/results-evidence";
import {
  useSourcingCardProfile,
  type SourcingCardProfileState,
} from "@/features/roles/components/candidate-review/use-sourcing-card-profile";

export type CandidateCardProps = Readonly<{
  row: SourcingResultsRowView;
  run: SourcingResultsRunView;
  review: SourcingResultsReviewRunView;
  /** PRO-344. Where this card sits in the chat, stored with a decision. */
  presentation: SourcingResultsDecisionPresentation;
  /** A near miss names what it falls short of in one muted line. */
  nearMiss: boolean;
  requirementLabels: Readonly<Record<string, string>>;
  roleId: string;
  threadId: string | null;
  /** Today's UTC day, read once on the server (PRO-331, P-1). */
  asOfUtc: string;
  t: Translate;
}>;

const termClassName = "type-caption text-muted-foreground";
const valueClassName = "min-w-0 break-words";

/** What a run written before the checklist knows of a person: its match, tier,
 * reason and the two history facts. A banded row's evidence is the fit list. */
function LegacyEvidence({
  row,
  run,
  t,
}: Readonly<{
  row: SourcingResultsRowView;
  run: SourcingResultsRunView;
  t: Translate;
}>) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
      <dt className={termClassName}>{t(matchOrScoreColumnKey(false))}</dt>
      <dd className={valueClassName}>{matchText(t, row)}</dd>
      <dt className={termClassName}>{t("results.columns.tier")}</dt>
      <dd className={valueClassName}>{tierText(t, row, run.status)}</dd>
      {run.judgementCriteriaCount > 0 ? (
        <>
          <dt className={termClassName}>{t("results.columns.reason")}</dt>
          <dd className={valueClassName}>{reasonText(t, row, run.status)}</dd>
        </>
      ) : null}
      <dt className={termClassName}>{t("results.columns.trajectory")}</dt>
      <dd className={valueClassName}>{trajectoryText(t, row)}</dd>
      <dt className={termClassName}>{t("results.columns.tenure")}</dt>
      <dd className={valueClassName}>{tenureText(t, row)}</dd>
    </dl>
  );
}

function roleLine(
  tc: ReturnType<
    typeof useTranslations<"Product.Role.sourcing.components.cards">
  >,
  row: SourcingResultsRowView,
): string | null {
  if (row.currentTitle !== null && row.currentCompanyName !== null) {
    return tc("roleAtCompany", {
      company: row.currentCompanyName,
      title: row.currentTitle,
    });
  }
  return row.currentTitle ?? row.currentCompanyName;
}

/** What the open details draw while the saved profile is read, and when it
 * cannot be: a loading line, a note that the profile is unavailable, or a
 * failure the Member can retry. */
function CandidateDetailsBody({
  asOfUtc,
  retry,
  state,
}: Readonly<{
  asOfUtc: string;
  retry: () => void;
  state: SourcingCardProfileState;
}>) {
  const tCard = useTranslations("Product.Role.sourcing.candidateCard");
  if (state.status === "loading") {
    return (
      <>
        <p className="sr-only" role="status">
          {tCard("detailsLoading")}
        </p>
        <div aria-hidden="true" className="flex flex-col gap-2">
          <Skeleton className="h-4 w-32 motion-reduce:animate-none" />
          <Skeleton className="h-12 w-full motion-reduce:animate-none" />
          <Skeleton className="h-4 w-24 motion-reduce:animate-none" />
          <Skeleton className="h-8 w-full motion-reduce:animate-none" />
        </div>
      </>
    );
  }
  if (state.status === "loaded") {
    return (
      <>
        <CandidateExperience asOfUtc={asOfUtc} profile={state.profile} />
        <CandidateEducation profile={state.profile} />
      </>
    );
  }
  if (state.status === "unavailable") {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="type-caption text-destructive" role="alert">
          {tCard("detailsFailed")}
        </p>
        <Button onClick={retry} size="xs" type="button" variant="outline">
          {tCard("detailsRetry")}
        </Button>
      </div>
    );
  }
  return (
    <p className="type-caption text-muted-foreground">
      {tCard("profileUnavailable")}
    </p>
  );
}

/** The experience and education the saved snapshot holds, folded behind one
 * toggle so a card stays short until a Member wants the history. The profile
 * itself is not part of the card: it is read when the toggle first opens. */
function CandidateDetails({
  asOfUtc,
  resultId,
  roleId,
  runId,
}: Readonly<{
  asOfUtc: string;
  resultId: string;
  roleId: string;
  runId: string;
}>) {
  const tc = useTranslations("Product.Role.sourcing.components.cards");
  const [open, setOpen] = useState(false);
  // Read here, not in the content, which is unmounted while the details are
  // closed: the answer then outlives a close and the next opening reads nothing.
  const { retry, state } = useSourcingCardProfile({
    active: open,
    resultId,
    roleId,
    runId,
  });
  // The Try again button is replaced by the loading line as the read starts,
  // so focus moves to the details region, which outlasts every state.
  const region = useRef<HTMLDivElement>(null);
  const retryAndKeepFocus = () => {
    region.current?.focus();
    retry();
  };
  return (
    <Collapsible onOpenChange={setOpen} open={open}>
      <CollapsibleTrigger
        render={
          <Button
            className="-ml-2 type-caption font-semibold text-muted-foreground"
            size="xs"
            type="button"
            variant="ghost"
          />
        }
      >
        {tc("details")}
        <ChevronDownIcon
          aria-hidden="true"
          className={open ? "rotate-180" : undefined}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">
        <div
          aria-label={tc("details")}
          className="flex flex-col gap-4 outline-none"
          ref={region}
          role="group"
          tabIndex={-1}
        >
          <CandidateDetailsBody
            asOfUtc={asOfUtc}
            retry={retryAndKeepFocus}
            state={state}
          />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function CardFit({
  corrections,
  requirementLabels,
  row,
  run,
  t,
}: Readonly<{
  corrections: RowCriterionCorrections;
  requirementLabels: Readonly<Record<string, string>>;
  row: SourcingResultsRowView;
  run: SourcingResultsRunView;
  t: Translate;
}>) {
  if (run.kind !== "checklist")
    return <LegacyEvidence row={row} run={run} t={t} />;
  return (
    <>
      <ChecklistEvidenceList
        corrections={corrections}
        requirementLabels={requirementLabels}
        row={row}
        runStatus={run.status}
        t={t}
      />
      {row.notFullyScored ? (
        <p className="type-caption text-muted-foreground">
          {t("results.tier.notFullyScored")}
        </p>
      ) : null}
    </>
  );
}

/**
 * One candidate as a card in the chat: initials or photo, name, "{title} at
 * {company}", location, the fit with each requirement and the Approve and Reject
 * controls, with the saved experience and education a toggle away. A near miss
 * adds one muted line naming what it falls short of. The card is built from the
 * run-pinned snapshot beside the row's own checklist evidence, so what a Member
 * reads is what the decision is fenced to.
 */
export function CandidateCard({
  asOfUtc,
  nearMiss,
  presentation,
  requirementLabels,
  review,
  roleId,
  row,
  run,
  t,
  threadId,
}: CandidateCardProps) {
  const tc = useTranslations("Product.Role.sourcing.components.cards");
  const format = useFormatter();
  const headingId = useId();
  const criterionCorrections = useCriterionCorrections();
  const saves = useCandidateDecisionSaves();
  const shortfall = nearMiss
    ? shortfallReadings(t, format, row, requirementLabels)
    : [];
  const unconfirmed = nearMiss
    ? unconfirmedLabels(row, requirementLabels)
    : { unchecked: [], undecided: [] };
  const role = roleLine(tc, row);

  // A row with a stored decision always shows it; otherwise the controls
  // appear only where the commands would accept them. A row with no control
  // still says where it stands, so the footer is never empty.
  const status = candidateStatus(row, saves.decisionFor(row.resultId));
  const statusLine = (
    <p className="flex items-start gap-2 type-body">
      <span className="mt-0.5">
        <CandidateStatusIcon
          scoring={statusIsScoring(status, run.status, row.fullyScored)}
          status={status}
        />
      </span>
      <span className="min-w-0 break-words">
        <CandidateStatus
          fullyScored={row.fullyScored}
          roleId={roleId}
          runStatus={run.status}
          status={status}
          t={t}
          threadId={threadId}
        />
      </span>
    </p>
  );
  // PRO-501: an undecided person an earlier run surfaced is decided here, and
  // until then the card still says where they were first surfaced. The
  // wrapper does not depend on the decision, so the controls keep their place
  // (and focus) when it lands.
  const controls =
    row.review !== null && decisionControlsShown(review, row) ? (
      <CandidateDecisionControls
        corrections={criterionCorrections.draftsOf(row)}
        presentation={presentation}
        reasons={review.rejectionReasons}
        roleId={roleId}
        row={row.review}
        runId={run.id}
        threadId={threadId}
      />
    ) : null;
  const footer =
    controls === null ? (
      statusLine
    ) : row.review?.decisionRow != null ? (
      <div className="flex w-full min-w-0 flex-col gap-2">
        {status.kind === "also_in" ? statusLine : null}
        {controls}
      </div>
    ) : (
      controls
    );

  return (
    <article
      aria-labelledby={headingId}
      className="flex h-full min-w-0 flex-col"
      data-result-id={row.resultId}
    >
      <Card className="h-full min-w-0 break-words" size="sm">
        <CardHeader>
          <div className="flex min-w-0 items-start gap-3">
            <Avatar size="lg">
              <AvatarImage
                alt=""
                referrerPolicy="no-referrer"
                src={row.photoUrl ?? undefined}
              />
              <AvatarFallback>{personInitials(row.fullName)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <h3
                className="type-card-title break-words outline-none focus-visible:underline"
                id={headingId}
                tabIndex={-1}
              >
                {row.fullName}
              </h3>
              {role === null ? null : (
                <p className="type-body break-words text-muted-foreground">
                  {role}
                </p>
              )}
              {row.location === null ? null : (
                <p className="type-caption break-words text-muted-foreground">
                  {row.location}
                </p>
              )}
            </div>
            {row.linkedinUrl === null ? null : (
              <a
                aria-label={t("results.linkedinLink", { name: row.fullName })}
                className={cn(
                  buttonVariants({ size: "icon-sm", variant: "outline" }),
                  "size-11 shrink-0 lg:size-7",
                )}
                href={row.linkedinUrl}
                rel="noreferrer"
                target="_blank"
              >
                <ExternalLinkIcon aria-hidden="true" />
              </a>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-3">
          <div className="flex flex-col gap-2">
            <CardFit
              corrections={criterionCorrections.forRow(row)}
              requirementLabels={requirementLabels}
              row={row}
              run={run}
              t={t}
            />
          </div>
          {shortfall.length === 0 ? null : (
            <p className="type-caption break-words text-muted-foreground">
              {tc("shortfall", { items: format.list(shortfall) })}
            </p>
          )}
          {unconfirmed.undecided.length === 0 ? null : (
            <p className="type-caption break-words text-muted-foreground">
              {tc("unconfirmed", { items: format.list(unconfirmed.undecided) })}
            </p>
          )}
          {unconfirmed.unchecked.length === 0 ? null : (
            <p className="type-caption break-words text-muted-foreground">
              {tc("unchecked", { items: format.list(unconfirmed.unchecked) })}
            </p>
          )}
          <CandidateDetails
            asOfUtc={asOfUtc}
            resultId={row.resultId}
            roleId={roleId}
            runId={run.id}
          />
        </CardContent>
        <CardFooter className="flex flex-wrap items-start gap-2 bg-card">
          {footer}
        </CardFooter>
      </Card>
    </article>
  );
}
