"use client";

import { useActionState, useEffect, useMemo, useTransition } from "react";

import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { CircleAlertIcon, UsersIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import type {
  SourcingChecklistEvidenceDetail,
  SourcingChecklistRequirementStatus,
  SourcingProfileJudgementVerdict,
} from "@provena/contracts";

import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import type {
  SourcingResultsPageQuery,
  SourcingResultsRowView,
  SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";
import {
  sourcingResultsHref,
  sourcingResultsQuerySignature,
} from "@/features/roles/sourcing-results-view-model";
import { candidateReviewHref } from "@/features/roles/scoped-review-query";
import { requestSourcingRunRescoreAction } from "@/features/roles/sourcing-actions";
import {
  idleSourcingRescoreActionState,
  type SourcingRescoreActionState,
} from "@/features/roles/sourcing-action-state";

import { currentRoleText } from "./sourcing-current-role-text";

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree, following `sourcing-controls.tsx`.
type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;
type Format = ReturnType<typeof useFormatter>;

const eligibilityKeys = {
  duplicate: "duplicate",
  eligible: "eligible",
  error: "error",
  recent_contact: "recentContact",
  suppressed: "suppressed",
} as const;

function eligibilityText(
  t: Translate,
  eligibility: SourcingResultsRowView["eligibility"],
  runStatus: string,
  fullyScored: boolean,
): string {
  // S6 (PRO-305): a checklist survivor of a judgement-bearing version reads
  // "Scoring…" while awaiting its verdict, the same copy an eligible row
  // shows mid-evaluation.
  if (eligibility === "awaiting_judgement") return t("results.status.scoring");
  if (eligibility === "eligible" && runStatus === "evaluating") {
    if (fullyScored) return t("results.status.scoredRunIncomplete");
    return t("results.status.scoring");
  }
  if (eligibility === "eligible" && runStatus === "failed") {
    return t(
      fullyScored
        ? "results.status.scoredRunIncomplete"
        : "results.status.scoringIncomplete",
    );
  }
  return t(`results.status.${eligibilityKeys[eligibility]}`);
}

/**
 * PRO-327. A person this run found who already has a Candidacy on the Role.
 * The status names where that Candidacy came from -- another chat by its
 * title, or an earlier run of this same chat by its number -- and what it was
 * decided, as words, and links there. It offers no review action: the decision
 * is the Candidacy's, made once, from wherever it was surfaced.
 */
function AlsoInStatus({
  alsoIn,
  roleId,
  t,
  threadId,
}: Readonly<{
  alsoIn: NonNullable<SourcingResultsRowView["alsoIn"]>;
  roleId: string;
  t: Translate;
  threadId: string | null;
}>) {
  if (
    alsoIn.runId === null ||
    alsoIn.strategyId === null ||
    alsoIn.decision === null
  ) {
    return <>{t("results.alsoIn.unknown")}</>;
  }
  const decision = t(`results.alsoIn.decision.${alsoIn.decision}`);
  const href =
    `/roles/${roleId}/sourcing?thread=${alsoIn.strategyId}&run=${alsoIn.runId}` as Route;
  const link = (chunks: React.ReactNode) => (
    <Link className="underline underline-offset-2" href={href}>
      {chunks}
    </Link>
  );
  return (
    <>
      {alsoIn.strategyId === threadId
        ? t.rich("results.alsoIn.run", {
            decision,
            link,
            run: alsoIn.runNumber ?? 0,
          })
        : t.rich("results.alsoIn.chat", {
            decision,
            link,
            title: alsoIn.threadTitle ?? t("threads.untitled"),
          })}
    </>
  );
}

function matchText(t: Translate, row: SourcingResultsRowView): string {
  if (row.eligibility !== "eligible") return t("results.match.notJudged");
  if (!row.fullyScored) {
    return row.matchScore === null
      ? t("results.match.provisionalNotRanked")
      : t("results.match.provisionalScore", {
          score: scoreText(row.matchScore),
        });
  }
  return row.evaluatedScore === null
    ? t("results.match.notRanked")
    : t("results.match.score", { score: scoreText(row.evaluatedScore) });
}

/** Stored scores have four decimal places; preserve threshold-neighbor values. */
function scoreText(score: number): string {
  return new Intl.NumberFormat("en", { maximumFractionDigits: 4 }).format(
    score,
  );
}

/** S1 (PRO-300). A checklist row's evaluation is written synchronously at
 * persistence time, so an eligible row is always fully scored -- unlike a
 * legacy run, there is no "evaluating" state to account for here. */
/** The Score/Match column header and cells share one key resolution, kept
 * out of JSX: the lint rule guarding catalog-backed copy flags a ternary of
 * two message-key literals written directly inside a `t()` call in JSX. */
function matchOrScoreColumnKey(
  isChecklist: boolean,
): "results.columns.match" | "results.columns.score" {
  return isChecklist ? "results.columns.score" : "results.columns.match";
}

function checklistScoreText(t: Translate, row: SourcingResultsRowView): string {
  // S6 (PRO-305): a survivor awaiting the AI judge shows its code-only score
  // as provisional; the judge can still lower it or hide the row.
  if (row.eligibility === "awaiting_judgement") {
    return row.displayedScore === null
      ? t("results.match.provisionalNotRanked")
      : t("results.match.provisionalChecklist", {
          score: scoreText(row.displayedScore),
        });
  }
  if (row.eligibility !== "eligible") return t("results.match.notJudged");
  return row.displayedScore === null
    ? t("results.match.notRanked")
    : t("results.match.score", { score: scoreText(row.displayedScore) });
}

/** S6 (PRO-305): the judge's four verdicts as plain words, keyed like
 * `whyStatusKey` rather than a template-literal `t()` call the locale-catalog
 * lint rule cannot verify. */
const whyVerdictKey = {
  met: "results.why.verdict.met",
  not: "results.why.verdict.not",
  not_enough_evidence: "results.why.verdict.notEnoughEvidence",
  partly: "results.why.verdict.partly",
} as const satisfies Record<SourcingProfileJudgementVerdict, string>;

const whyBadgeVariant = {
  fail: "destructive",
  near: "warning",
  pass: "success",
  pending_judgement: "outline",
  unverified: "outline",
} as const satisfies Record<SourcingChecklistRequirementStatus, string>;

const whyStatusKey = {
  fail: "results.why.notMet",
  near: "results.why.near",
  pass: "results.why.met",
  pending_judgement: "results.why.pending",
  unverified: "results.why.unverified",
} as const satisfies Record<SourcingChecklistRequirementStatus, string>;

/** S3 (PRO-302): which of the two growth labels a `WhyChips` growth chip
 * uses, keyed the same way `whyStatusKey` is rather than a ternary `t()`
 * call the locale-catalog lint rule cannot statically verify. */
const growthMeasuredKey = {
  today: "results.why.growthToday",
  while_there: "results.why.growthWhileThere",
} as const satisfies Record<"today" | "while_there", string>;

/** PRO-313: the same two-label lookup for a company stage and a headcount, so
 * the label is whatever `stageMeasured` says and never an assumption. */
const stageMeasuredKey = {
  today: "results.why.stageToday",
  while_there: "results.why.stageWhileThere",
} as const satisfies Record<"today" | "while_there", string>;

const headcountMeasuredKey = {
  today: "results.why.headcountToday",
  while_there: "results.why.headcountWhileThere",
} as const satisfies Record<"today" | "while_there", string>;

const genderKey = {
  female: "results.why.genderFemale",
  male: "results.why.genderMale",
} as const satisfies Record<"female" | "male", string>;

const isoDayPattern = /^\d{4}-\d{2}-\d{2}$/u;

/** PRO-318: "Mar 2026" from an evidence ISO day, in UTC like every date the
 * app formats. Null for a value that is not a calendar day, so the caption is
 * dropped rather than printed as "Invalid Date". */
function roundMonthYear(format: Format, isoDay: string): string | null {
  if (!isoDayPattern.test(isoDay)) return null;
  const date = new Date(`${isoDay}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? null
    : format.dateTime(date, "monthYear");
}

/**
 * PRO-313. The figures a requirement was decided on, in a fixed order, read
 * from evidence keys only: a figure appears when its own key is set, a stage
 * or headcount carries the evidence's `stageMeasured` label and nothing when
 * that is null, and an estimate or inference is never shown without saying so
 * ("about", "at least", "Likely ... from first name"). Nothing is computed
 * here beyond comparing a graduation year with `currentYear`.
 *
 * PRO-318: a funding round (`companyRoundOn`) takes the stage slot. Its
 * `companyStage` is the round's own stage, never a held stage, so it is not
 * labelled "while there" or "today". A failing requirement carries the newest
 * round on record ("Last raised ..."); the date is printed as given and never
 * compared with the clock or the window.
 */
function whyDetails(
  t: Translate,
  format: Format,
  evidence: SourcingChecklistEvidenceDetail,
  status: SourcingChecklistRequirementStatus,
  currentYear: number,
): string[] {
  const details: string[] = [];
  const measured = evidence.stageMeasured;
  if (evidence.companyRoundOn !== null) {
    const date = roundMonthYear(format, evidence.companyRoundOn);
    const roundStage = evidence.companyStage;
    if (date === null) {
      // Nothing honest to say about a round whose date cannot be read.
    } else if (roundStage === "ipo") {
      details.push(t("results.why.wentPublic", { date }));
    } else if (status === "fail") {
      details.push(
        roundStage === null
          ? t("results.why.lastRaisedUntyped", { date })
          : t("results.why.lastRaisedStage", {
              date,
              stage: t(`checklist.definitions.stages.${roundStage}`),
            }),
      );
    } else {
      details.push(
        roundStage === null
          ? t("results.why.raisedUntyped", { date })
          : t("results.why.raisedStage", {
              date,
              stage: t(`checklist.definitions.stages.${roundStage}`),
            }),
      );
    }
  } else if (evidence.companyStage !== null) {
    const stage = t(`checklist.definitions.stages.${evidence.companyStage}`);
    details.push(
      measured === null ? stage : t(stageMeasuredKey[measured], { stage }),
    );
  }
  if (evidence.companyHeadcount !== null) {
    const count = evidence.companyHeadcount;
    details.push(
      measured === null
        ? t("results.why.headcount", { count })
        : t(headcountMeasuredKey[measured], { count }),
    );
  }
  const age = evidence.estimatedAge;
  const graduationYear = evidence.graduationYear;
  if (age !== null) {
    const basis = evidence.ageBasis;
    if (evidence.truncated === true && basis === "first_job") {
      details.push(t("results.why.ageAtLeastFromFirstJob", { age }));
    } else if (basis === "degree_start" || basis === "degree_end") {
      details.push(
        graduationYear === null
          ? t("results.why.ageFromDegree", { age })
          : graduationYear <= currentYear
            ? t("results.why.ageGraduated", {
                age,
                year: String(graduationYear),
              })
            : t("results.why.ageGraduates", {
                age,
                year: String(graduationYear),
              }),
      );
    } else if (basis === "high_school") {
      details.push(t("results.why.ageFromHighSchool", { age }));
    } else if (basis === "first_job") {
      details.push(t("results.why.ageFromFirstJob", { age }));
    } else {
      details.push(t("results.why.age", { age }));
    }
  } else if (graduationYear !== null) {
    details.push(
      graduationYear <= currentYear
        ? t("results.why.graduated", { year: String(graduationYear) })
        : t("results.why.graduates", { year: String(graduationYear) }),
    );
  }
  if (evidence.inferredGender !== null) {
    details.push(t(genderKey[evidence.inferredGender]));
  }
  return details;
}

/** S1 (PRO-300). One chip per requirement, never colour alone: the badge
 * variant is a supplementary visual cue, but the label and status word are
 * both plain text a screen reader announces the same way a sighted Member
 * reads them. A requirement id the current strategy no longer carries (it
 * was removed or renamed since this row was searched) falls back to the raw
 * id rather than failing the whole row. */
function WhyChips({
  requirementLabels,
  row,
  t,
}: Readonly<{
  requirementLabels: Readonly<Record<string, string>>;
  row: SourcingResultsRowView;
  t: Translate;
}>) {
  const format = useFormatter();
  // S6 (PRO-305): a survivor awaiting the AI judge carries no stored
  // evidence yet -- one "Scoring…" chip stands in for the whole row.
  if (row.checklistEvidence === null) {
    return row.scoringState === "pending" ? (
      <ul className="flex flex-wrap gap-1.5">
        <li>
          <Badge variant="outline">{t("results.why.pending")}</Badge>
        </li>
      </ul>
    ) : null;
  }
  const currentYear = new Date().getUTCFullYear();
  return (
    <ul className="flex flex-wrap gap-1.5">
      {row.checklistEvidence.requirements.map((item) => {
        const label = requirementLabels[item.id] ?? item.id;
        // S6 (PRO-305): a judged requirement names the judge's verdict, and
        // its one-sentence explanation stays visible beneath the chip. A
        // judgement requirement the judge never resolved reads "Not judged"
        // on a not-fully-scored row and "Scoring…" otherwise.
        if (item.judgement !== null) {
          const verdict = t(whyVerdictKey[item.judgement.verdict]);
          return (
            <li className="max-w-full space-y-0.5" key={item.id}>
              <Badge variant={whyBadgeVariant[item.status]}>
                {t("results.why.chip", { label, status: verdict })}
              </Badge>
              <p className="type-caption text-muted-foreground">
                {item.judgement.explanation}
              </p>
            </li>
          );
        }
        const status =
          item.status === "pending_judgement" && row.notFullyScored
            ? t("results.why.notJudged")
            : t(whyStatusKey[item.status]);
        // S3 (PRO-302): a requirement an `employer_definition` branch decided
        // carries a growth figure and whether it was measured while the
        // person was there or against today's snapshot.
        const growthPercent = item.evidence.growthPctPerYear;
        const growthMeasured = item.evidence.growthMeasured;
        const text =
          growthPercent === null || growthMeasured === null
            ? t("results.why.chip", { label, status })
            : t("results.why.chipWithGrowth", {
                growth: t(growthMeasuredKey[growthMeasured], {
                  percent: growthPercent,
                }),
                label,
                status,
              });
        const details = whyDetails(
          t,
          format,
          item.evidence,
          item.status,
          currentYear,
        );
        return (
          <li className="max-w-full space-y-0.5" key={item.id}>
            <Badge variant={whyBadgeVariant[item.status]}>{text}</Badge>
            {details.length === 0 ? null : (
              <p className="type-caption text-muted-foreground">
                {details.join(" · ")}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A row without saved Tier evidence may still be evaluating, may be
 * ineligible, or may be missing a complete evaluation. */
function unscoredKind(
  row: SourcingResultsRowView,
  runStatus: string,
): "notFullyScored" | "notJudged" | "pending" {
  if (row.eligibility !== "eligible") return "notJudged";
  return runStatus === "evaluating" ? "pending" : "notFullyScored";
}

function tierText(
  t: Translate,
  row: SourcingResultsRowView,
  runStatus: string,
): string {
  return row.tier === null
    ? row.fullyScored && row.evaluationKind === "not_ranked"
      ? t("results.match.notRanked")
      : t(`results.tier.${unscoredKind(row, runStatus)}`)
    : t("results.tier.value", { tier: row.tier });
}

function reasonText(
  t: Translate,
  row: SourcingResultsRowView,
  runStatus: string,
): string {
  return (
    row.rankingReason ?? t(`results.reason.${unscoredKind(row, runStatus)}`)
  );
}

/** One decimal place, e.g. "2.9" -- `results.trajectory.detail` and
 * `results.tenure.average` interpolate this as plain text, not an ICU
 * `{years, number}` placeholder, so the rounding happens here. */
function monthsToYearsText(months: number): string {
  return (Math.round((months / 12) * 10) / 10).toFixed(1);
}

function trajectoryText(t: Translate, row: SourcingResultsRowView): string {
  if (
    row.trajectory.label === "unknown" ||
    row.trajectory.spanMonths === null
  ) {
    return t("results.trajectory.unknown");
  }
  const label = t(`results.trajectory.${row.trajectory.label}`);
  const detail = t("results.trajectory.detail", {
    promotions: row.trajectory.promotions,
    years: monthsToYearsText(row.trajectory.spanMonths),
  });
  return `${label}${detail}`;
}

function tenureText(t: Translate, row: SourcingResultsRowView): string {
  if (row.tenure.averageMonths === null) return t("results.tenure.unknown");
  return t("results.tenure.average", {
    years: monthsToYearsText(row.tenure.averageMonths),
  });
}

function EmptyCard({
  description,
  title,
}: Readonly<{ description: string; title: string }>) {
  return (
    <Empty className="min-h-36 border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <UsersIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function ResultsFilters({
  query,
  view,
  navigate,
  t,
  busy,
  hideTier,
}: Readonly<{
  query: SourcingResultsPageQuery;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  navigate: (next: SourcingResultsPageQuery) => void;
  t: Translate;
  busy: boolean;
  /** S1 (PRO-300): a checklist run's own Match/Near-miss tabs replace the
   * legacy Tier filter, which the database also refuses alongside a band. */
  hideTier: boolean;
}>) {
  const companyOptions = [...view.companyOptions];
  if (
    query.company !== null &&
    !companyOptions.some((item) => item.value === query.company)
  ) {
    companyOptions.push({
      value: query.company,
      label: t("results.filters.unknownSelectedCompany"),
    });
  }
  const change = (patch: Partial<SourcingResultsPageQuery>) =>
    navigate({ ...query, ...patch, page: 1 });
  const hasFilters =
    query.company !== null ||
    (!hideTier && query.tier !== "all") ||
    query.score !== "all";
  const companyItems = [
    { value: "all", label: t("results.filters.all") },
    ...companyOptions.map((option) => ({
      value: option.value,
      label:
        option.value === "unknown"
          ? t("results.filters.companyNotRecorded")
          : option.label,
    })),
  ];
  const tierItems = [
    { value: "all", label: t("results.filters.all") },
    ...([1, 2, 3] as const).map((tier) => ({
      value: String(tier),
      label: t("results.tier.value", { tier }),
    })),
    { value: "not_fully_scored", label: t("results.tier.notFullyScored") },
  ];
  const scoreItems = [
    { value: "all", label: t("results.filters.all") },
    { value: "80_plus", label: t("results.filters.score80Plus") },
    { value: "50_to_80", label: t("results.filters.score50To80") },
    { value: "below_50", label: t("results.filters.scoreBelow50") },
  ];
  const pageSizeItems = ([25, 50, 100] as const).map((size) => ({
    value: String(size),
    label: String(size),
  }));
  return (
    <div
      className="flex flex-wrap items-end gap-3"
      role="group"
      aria-label={t("results.filters.title")}
    >
      <div className="min-w-40 flex-1 space-y-1 sm:max-w-64">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-company"
        >
          {t("results.filters.company")}
        </label>
        <Select
          disabled={busy}
          items={companyItems}
          value={query.company ?? "all"}
          onValueChange={(value) =>
            change({ company: value === "all" ? null : value })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-company"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {companyItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {hideTier ? null : (
        <div className="min-w-36 space-y-1">
          <label
            className="type-label font-medium"
            htmlFor="sourcing-results-tier"
          >
            {t("results.filters.tier")}
          </label>
          <Select
            disabled={busy}
            items={tierItems}
            value={query.tier}
            onValueChange={(value) =>
              change({ tier: value as SourcingResultsPageQuery["tier"] })
            }
          >
            <SelectTrigger
              className="w-full"
              id="sourcing-results-tier"
              size="sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {tierItems.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="min-w-40 space-y-1">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-score"
        >
          {t("results.filters.score")}
        </label>
        <Select
          disabled={busy}
          items={scoreItems}
          value={query.score}
          onValueChange={(value) =>
            change({ score: value as SourcingResultsPageQuery["score"] })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-score"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {scoreItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-32 space-y-1">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-size"
        >
          {t("results.filters.pageSize")}
        </label>
        <Select
          disabled={busy}
          items={pageSizeItems}
          value={String(query.pageSize)}
          onValueChange={(value) =>
            change({
              pageSize: Number(value) as SourcingResultsPageQuery["pageSize"],
            })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-size"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {pageSizeItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {hasFilters ? (
        <Button
          disabled={busy}
          onClick={() => change({ company: null, tier: "all", score: "all" })}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("results.filters.clear")}
        </Button>
      ) : null}
    </div>
  );
}

function ResultsPagination({
  query,
  view,
  href,
  navigate,
  t,
  busy,
}: Readonly<{
  query: SourcingResultsPageQuery;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  href: (page: number) => string;
  navigate: (next: SourcingResultsPageQuery) => void;
  t: Translate;
  busy: boolean;
}>) {
  const { pagination } = view;
  const pageNumbers = Array.from(
    { length: pagination.totalPages },
    (_, index) => index + 1,
  );
  return (
    <nav
      aria-label={t("results.pagination.label")}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <p className="type-caption text-muted-foreground" role="status">
        {t("results.pagination.range", {
          start: pagination.rangeStart,
          end: pagination.rangeEnd,
          total: pagination.totalCount,
        })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {pagination.hasPrevious && !busy ? (
          <Link
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={href(pagination.page - 1) as Route}
            prefetch={false}
            scroll={false}
          >
            {t("results.pagination.previous")}
          </Link>
        ) : (
          <Button disabled size="sm" type="button" variant="outline">
            {t("results.pagination.previous")}
          </Button>
        )}
        <label className="type-label" htmlFor="sourcing-results-page">
          {t("results.pagination.pageLabel")}
        </label>
        <Select
          items={pageNumbers.map((page) => ({
            value: String(page),
            label: String(page),
          }))}
          value={String(pagination.page)}
          disabled={pagination.totalPages === 0 || busy}
          onValueChange={(value) => navigate({ ...query, page: Number(value) })}
        >
          <SelectTrigger id="sourcing-results-page" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {pageNumbers.map((page) => (
              <SelectItem key={page} value={String(page)}>
                {page}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="type-caption text-muted-foreground">
          {t("results.pagination.ofPages", { pages: pagination.totalPages })}
        </span>
        {pagination.hasNext && !busy ? (
          <Link
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={href(pagination.page + 1) as Route}
            prefetch={false}
            scroll={false}
          >
            {t("results.pagination.next")}
          </Link>
        ) : (
          <Button disabled size="sm" type="button" variant="outline">
            {t("results.pagination.next")}
          </Button>
        )}
      </div>
    </nav>
  );
}

/** S1 (PRO-300). The Matches / Near-misses tabs above a checklist run's own
 * table: `band` is already resolved (never "all") by the caller, and
 * counts come from the run summary, independent of the requested band or
 * visible page. */
function ResultsBandTabs({
  band,
  busy,
  navigate,
  query,
  t,
  view,
}: Readonly<{
  band: "match" | "near_miss";
  busy: boolean;
  navigate: (next: SourcingResultsPageQuery) => void;
  query: SourcingResultsPageQuery;
  t: Translate;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
}>) {
  return (
    <Tabs
      value={band}
      onValueChange={(value) =>
        navigate({
          ...query,
          band: value as "match" | "near_miss",
          page: 1,
          tier: "all",
        })
      }
    >
      <TabsList aria-label={t("results.band.tabsLabel")}>
        <TabsTrigger value="match" disabled={busy} className="px-3">
          {t("results.band.matchWithCount", { count: view.run.matchCount })}
        </TabsTrigger>
        <TabsTrigger value="near_miss" disabled={busy} className="px-3">
          {t("results.band.nearMissWithCount", {
            count: view.run.nearMissCount,
          })}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

function ResultsTable({
  query,
  navigate,
  href,
  roleId,
  t,
  threadId,
  view,
  busy,
  requirementLabels,
}: Readonly<{
  query: SourcingResultsPageQuery;
  navigate: (next: SourcingResultsPageQuery) => void;
  href: (page: number) => string;
  roleId: string;
  t: Translate;
  threadId: string | null;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  busy: boolean;
  requirementLabels: Readonly<Record<string, string>>;
}>) {
  // Judgement-only reasons are absent in signal-only runs; deterministic Tier
  // is still real saved evaluation evidence and remains visible.
  const hasJudgement = view.run.judgementCriteriaCount > 0;
  const isChecklist = view.run.kind === "checklist";
  const band: "match" | "near_miss" =
    query.band === "near_miss" ? "near_miss" : "match";

  return (
    <div aria-busy={busy} className="@container/results min-w-0 space-y-3">
      <p className="type-caption text-muted-foreground">
        {isChecklist
          ? t("results.summaryChecklist", {
              hiddenCount: view.run.hiddenCount,
              matchCount: view.run.matchCount,
              nearMissCount: view.run.nearMissCount,
              runNumber: view.run.runNumber,
            })
          : t("results.summary", {
              netNewCount: view.run.netNewCount,
              returnedCount: view.run.returnedCount,
              runNumber: view.run.runNumber,
            })}
        {view.run.status === "evaluating"
          ? view.run.pendingJudgementCount > 0
            ? t("results.scoringNoteJudgement", {
                pendingCount: view.run.pendingJudgementCount,
              })
            : t("results.scoringNote")
          : null}
      </p>
      {isChecklist ? (
        <ResultsBandTabs
          band={band}
          busy={busy}
          navigate={navigate}
          query={query}
          t={t}
          view={view}
        />
      ) : null}
      <ResultsFilters
        busy={busy}
        hideTier={isChecklist}
        query={query}
        view={view}
        navigate={navigate}
        t={t}
      />
      {view.rows.length === 0 ? (
        <EmptyCard
          description={
            view.pagination.totalCount === 0 &&
            (query.company !== null ||
              (!isChecklist && query.tier !== "all") ||
              query.score !== "all")
              ? t("results.filters.noMatchesDescription")
              : isChecklist
                ? t("results.band.emptyDescription")
                : t("results.emptyAfterRunDescription")
          }
          title={
            view.pagination.totalCount === 0 &&
            (query.company !== null ||
              (!isChecklist && query.tier !== "all") ||
              query.score !== "all")
              ? t("results.filters.noMatchesTitle")
              : isChecklist
                ? t("results.band.emptyTitle")
                : t("results.emptyAfterRunTitle")
          }
        />
      ) : (
        <Table
          className="block @2xl/results:table @2xl/results:min-w-[1080px] @2xl/results:table-auto"
          role="table"
          scrollRegionLabel={t("results.tableScrollLabel")}
        >
          <TableCaption className="sr-only">
            {t("results.caption", { returnedCount: view.run.returnedCount })}
          </TableCaption>
          <TableHeader
            className="sr-only @2xl/results:not-sr-only @2xl/results:table-header-group"
            role="rowgroup"
          >
            <TableRow role="row">
              <TableHead
                className="w-[20%] min-w-44 whitespace-normal"
                role="columnheader"
                scope="col"
              >
                {t("results.columns.candidate")}
              </TableHead>
              <TableHead role="columnheader" scope="col">
                {t("results.columns.currentRole")}
              </TableHead>
              <TableHead role="columnheader" scope="col">
                {t(matchOrScoreColumnKey(isChecklist))}
              </TableHead>
              {isChecklist ? (
                <TableHead
                  className="min-w-40 whitespace-normal"
                  role="columnheader"
                  scope="col"
                >
                  {t("results.columns.why")}
                </TableHead>
              ) : (
                <TableHead
                  className="min-w-20 whitespace-normal"
                  role="columnheader"
                  scope="col"
                >
                  {t("results.columns.tier")}
                </TableHead>
              )}
              {!isChecklist && hasJudgement ? (
                <TableHead role="columnheader" scope="col">
                  {t("results.columns.reason")}
                </TableHead>
              ) : null}
              <TableHead
                className="min-w-36 whitespace-normal"
                role="columnheader"
                scope="col"
              >
                {t("results.columns.trajectory")}
              </TableHead>
              <TableHead
                className="min-w-28 whitespace-normal"
                role="columnheader"
                scope="col"
              >
                {t("results.columns.tenure")}
              </TableHead>
              <TableHead role="columnheader" scope="col">
                {t("results.columns.status")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody
            className="block @2xl/results:table-row-group"
            role="rowgroup"
          >
            {view.rows.map((row) => {
              return (
                <TableRow
                  className="block py-3 @2xl/results:table-row @2xl/results:py-0"
                  key={row.resultId}
                  role="row"
                >
                  <TableCell
                    className="block min-w-0 break-words whitespace-normal @2xl/results:table-cell"
                    role="cell"
                  >
                    <p className="font-medium">{row.fullName}</p>
                    {row.linkedinUrl === null ? null : (
                      <a
                        className="type-caption text-muted-foreground underline underline-offset-2"
                        href={row.linkedinUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {t("results.linkedinLink", { name: row.fullName })}
                      </a>
                    )}
                  </TableCell>
                  <TableCell
                    className="block min-w-0 break-words whitespace-normal @2xl/results:table-cell"
                    role="cell"
                  >
                    {currentRoleText(row) ?? t("results.noCurrentRole")}
                  </TableCell>
                  <TableCell
                    className="block whitespace-normal @2xl/results:table-cell"
                    role="cell"
                  >
                    <span className="sr-only @2xl/results:hidden">
                      {t(matchOrScoreColumnKey(isChecklist))}
                    </span>
                    {isChecklist
                      ? checklistScoreText(t, row)
                      : matchText(t, row)}
                    {isChecklist && row.notFullyScored ? (
                      <span className="block type-caption text-muted-foreground">
                        {t("results.tier.notFullyScored")}
                      </span>
                    ) : null}
                  </TableCell>
                  {isChecklist ? (
                    <TableCell
                      className="block min-w-0 break-words whitespace-normal @2xl/results:table-cell"
                      role="cell"
                    >
                      <span className="sr-only @2xl/results:hidden">
                        {t("results.columns.why")}
                      </span>
                      <WhyChips
                        requirementLabels={requirementLabels}
                        row={row}
                        t={t}
                      />
                    </TableCell>
                  ) : (
                    <TableCell
                      className="block whitespace-normal @2xl/results:table-cell"
                      role="cell"
                    >
                      <span className="sr-only @2xl/results:hidden">
                        {t("results.columns.tier")}
                      </span>
                      {tierText(t, row, view.run.status)}
                    </TableCell>
                  )}
                  {!isChecklist && hasJudgement ? (
                    <TableCell
                      className="block min-w-0 break-words whitespace-normal @2xl/results:table-cell"
                      role="cell"
                    >
                      <span className="sr-only @2xl/results:hidden">
                        {t("results.columns.reason")}
                      </span>
                      {reasonText(t, row, view.run.status)}
                    </TableCell>
                  ) : null}
                  <TableCell
                    className="block whitespace-normal @2xl/results:table-cell"
                    role="cell"
                  >
                    <span className="sr-only @2xl/results:hidden">
                      {t("results.columns.trajectory")}
                    </span>
                    {trajectoryText(t, row)}
                  </TableCell>
                  <TableCell
                    className="block whitespace-normal @2xl/results:table-cell"
                    role="cell"
                  >
                    <span className="sr-only @2xl/results:hidden">
                      {t("results.columns.tenure")}
                    </span>
                    {tenureText(t, row)}
                  </TableCell>
                  <TableCell
                    className="block whitespace-normal @2xl/results:table-cell"
                    role="cell"
                  >
                    <span className="sr-only @2xl/results:hidden">
                      {t("results.columns.status")}
                    </span>
                    {row.alsoIn === null ? (
                      eligibilityText(
                        t,
                        row.eligibility,
                        view.run.status,
                        row.fullyScored,
                      )
                    ) : (
                      <AlsoInStatus
                        alsoIn={row.alsoIn}
                        roleId={roleId}
                        t={t}
                        threadId={threadId}
                      />
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
      <ResultsPagination
        busy={busy}
        href={href}
        navigate={navigate}
        query={query}
        view={view}
        t={t}
      />
    </div>
  );
}

/**
 * The selected run's summary and one stable, server-filtered result page,
 * independently of the strategy and Run controls above it. A failed read
 * shows its own unavailable state.
 */
export function SourcingResults({
  data,
  roleId,
  query,
  querySignature,
}: Readonly<{
  data: SourcingResultsData;
  roleId: string;
  query: SourcingResultsPageQuery;
  querySignature: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const router = useRouter();
  const [navigationPending, startNavigation] = useTransition();
  const liveSearchParams = useSearchParams();
  const currentSearch = liveSearchParams?.toString() ?? "";
  const liveSignature = sourcingResultsQuerySignature(
    new URLSearchParams(currentSearch),
  );
  const [rescoreState, rescoreAction, rescorePending] = useActionState(
    (previousState: SourcingRescoreActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return requestSourcingRunRescoreAction(previousState, formData);
    },
    idleSourcingRescoreActionState,
  );
  const loadedRun =
    data.status === "ready" && data.view.outcome === "loaded"
      ? data.view.run
      : null;
  const queuedRepairAwaitingRead =
    rescoreState.status === "queued" &&
    loadedRun?.id === rescoreState.runId &&
    loadedRun.status === "failed" &&
    loadedRun.evaluationJobId === rescoreState.expectedEvaluationJobId;

  const loadedView =
    data.status === "ready" && data.view.outcome === "loaded"
      ? data.view
      : null;
  // S1 (PRO-300): "Matches" is a checklist run's default tab. The server
  // loader already resolved an unset ("all") band to "match" for the rows it
  // returned, so this mirrors that resolution for the URL and every href this
  // component builds -- the alternative, rendering with `query.band` as-is,
  // would show the Matches tab's own rows under a "Near misses" label until
  // the canonicalization effect below caught up.
  const effectiveQuery: SourcingResultsPageQuery = useMemo(
    () =>
      loadedView !== null &&
      loadedView.run.kind === "checklist" &&
      query.band === "all"
        ? { ...query, band: "match" as const, tier: "all" as const }
        : query,
    [loadedView, query],
  );
  const navigate = (next: SourcingResultsPageQuery) => {
    if (loadedView === null) return;
    startNavigation(() =>
      router.push(
        sourcingResultsHref(
          roleId,
          currentSearch,
          next,
          loadedView.run.id,
          data.status === "ready" ? (data.threadId ?? undefined) : undefined,
        ) as Route,
        { scroll: false },
      ),
    );
  };

  useEffect(() => {
    if (loadedView === null || liveSignature !== querySignature) return;
    const pinnedRunId = new URLSearchParams(currentSearch).get("run");
    const canonical = sourcingResultsHref(
      roleId,
      currentSearch,
      {
        ...effectiveQuery,
        page: loadedView.pagination.page,
      },
      pinnedRunId !== null && pinnedRunId !== loadedView.run.id
        ? loadedView.run.id
        : undefined,
    );
    const current = `/roles/${roleId}/sourcing${currentSearch ? `?${currentSearch}` : ""}`;
    if (canonical !== current)
      router.replace(canonical as Route, { scroll: false });
  }, [
    currentSearch,
    effectiveQuery,
    liveSignature,
    loadedView,
    querySignature,
    roleId,
    router,
  ]);

  useEffect(() => {
    if (loadedRun?.status !== "evaluating" && !queuedRepairAwaitingRead) return;
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      if (ticks > 90) return;
      if (document.visibilityState === "visible") router.refresh();
    }, 2_000);
    return () => clearInterval(timer);
  }, [loadedRun?.status, queuedRepairAwaitingRead, router]);

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="type-section-title">
          <h2>{t("results.title")}</h2>
        </CardTitle>
      </CardHeader>
      {data.status === "unavailable" ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("results.unavailableTitle")}</AlertTitle>
          <AlertDescription>
            {t("results.unavailableDescription")}
          </AlertDescription>
        </Alert>
      ) : data.view.outcome === "no_completed_run" ? (
        <EmptyCard
          description={t("results.emptyDescription")}
          title={t("results.emptyTitle")}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <ResultsTable
            busy={navigationPending}
            href={(page) =>
              sourcingResultsHref(
                roleId,
                currentSearch,
                { ...effectiveQuery, page },
                loadedView!.run.id,
                data.status === "ready"
                  ? (data.threadId ?? undefined)
                  : undefined,
              )
            }
            navigate={navigate}
            query={effectiveQuery}
            requirementLabels={
              data.status === "ready" ? data.requirementLabels : {}
            }
            roleId={roleId}
            t={t}
            threadId={data.status === "ready" ? data.threadId : null}
            view={data.view}
          />
          {data.view.run.eligibleCount > 0 ? (
            <p className="px-4 text-sm text-muted-foreground">
              {t("results.scoredCount", {
                scored: data.view.run.scoredCount,
                eligible: data.view.run.eligibleCount,
              })}
            </p>
          ) : null}
          {data.view.run.kind !== "checklist" &&
          data.view.run.status === "failed" &&
          data.view.run.failureCode === "sourcing_scoring_incomplete" ? (
            <div className="space-y-3 border-t px-4 pt-4">
              <Alert variant="destructive">
                <CircleAlertIcon aria-hidden="true" />
                <AlertTitle>{t("results.incomplete.title")}</AlertTitle>
                <AlertDescription>
                  {t("results.incomplete.description")}
                </AlertDescription>
              </Alert>
              <form action={rescoreAction}>
                <input name="roleId" type="hidden" value={roleId} />
                <input name="runId" type="hidden" value={data.view.run.id} />
                <input
                  name="expectedEvaluationJobId"
                  type="hidden"
                  value={data.view.run.evaluationJobId ?? ""}
                />
                <input name="idempotencyKey" type="hidden" value="" />
                <Button
                  disabled={rescorePending || queuedRepairAwaitingRead}
                  type="submit"
                >
                  {t("results.incomplete.retry")}
                </Button>
              </form>
              {rescoreState.status === "error" ? (
                <p role="alert" className="text-sm text-destructive">
                  {t(`results.incomplete.errors.${rescoreState.code}`)}
                </p>
              ) : null}
            </div>
          ) : null}
          {data.review?.outcome === "loaded" &&
          data.view.run.status === "completed" &&
          data.review.queue.selectedResultId !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <p className="text-sm text-muted-foreground">
                {t("results.review.description", {
                  run: data.review.queue.runNumber,
                })}
                <span className="block">
                  {t("results.review.counts", {
                    pending: data.review.queue.pendingCount,
                    skipped: data.review.queue.skippedCount,
                  })}
                </span>
              </p>
              <Link
                className={buttonVariants()}
                href={candidateReviewHref(roleId, {
                  runId: data.review.queue.runId,
                  pass: "pending",
                  afterResultId: null,
                  candidateId: data.review.queue.selectedResultId,
                })}
              >
                {t("results.review.action", {
                  count: data.review.queue.pendingCount,
                })}
              </Link>
            </div>
          ) : data.view.run.status === "completed" &&
            data.review?.outcome === "no_pending_candidates" &&
            data.review.queue.skippedCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <p className="text-sm text-muted-foreground">
                {t("results.review.counts", {
                  pending: data.review.queue.pendingCount,
                  skipped: data.review.queue.skippedCount,
                })}
              </p>
              <Link
                className={buttonVariants()}
                href={candidateReviewHref(roleId, {
                  runId: data.review.queue.runId,
                  pass: "skipped",
                  afterResultId: null,
                  candidateId: null,
                })}
              >
                {t("results.review.reviewSkipped", {
                  count: data.review.queue.skippedCount,
                })}
              </Link>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  );
}
