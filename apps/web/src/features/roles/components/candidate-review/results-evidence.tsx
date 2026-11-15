"use client";

import Link from "next/link";
import type { Route } from "next";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  CircleHelpIcon,
  CircleMinusIcon,
  CircleXIcon,
  LoaderCircleIcon,
  type LucideIcon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";

import type {
  SourcingChecklistEvidence,
  SourcingChecklistEvidenceDetail,
  SourcingChecklistRequirementStatus,
  SourcingProfileJudgementVerdict,
} from "@provena/contracts";

import { cn } from "@/lib/utils";
import type { CriterionCorrectionDraft } from "@/features/roles/criterion-verdict-corrections";
import type {
  SourcingCandidateStatusView,
  SourcingResultsReviewRowView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";

import { CriterionVerdictPopover } from "./criterion-verdict-popover";
import type { RowCriterionCorrections } from "./use-criterion-corrections";

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree, following `sourcing-action-footer.tsx`.
export type Translate = ReturnType<
  typeof useTranslations<"Product.Role.sourcing">
>;
export type Format = ReturnType<typeof useFormatter>;

// The catalogue-usage check attributes a message to the file that calls
// `useTranslations`, and this module takes its translator as an argument, so
// every dynamic lookup is a table of full keys rather than a template literal.
const eligibilityKeys = {
  duplicate: "results.status.duplicate",
  eligible: "results.status.eligible",
  error: "results.status.error",
  recent_contact: "results.status.recentContact",
  suppressed: "results.status.suppressed",
} as const;

const alsoInDecisionKeys = {
  approved: "results.alsoIn.decision.approved",
  pending: "results.alsoIn.decision.pending",
  rejected: "results.alsoIn.decision.rejected",
  skipped: "results.alsoIn.decision.skipped",
} as const;

const candidateStatusKeys = {
  approved: "results.candidateStatus.approved",
  approvedWithReason: "results.candidateStatus.approvedWithReason",
  rejected: "results.candidateStatus.rejected",
  rejectedNoReason: "results.candidateStatus.rejectedNoReason",
  undecidedEligible: "results.candidateStatus.undecidedEligible",
} as const;

const tierUnscoredKeys = {
  notFullyScored: "results.tier.notFullyScored",
  notJudged: "results.tier.notJudged",
  pending: "results.tier.pending",
} as const;

const reasonUnscoredKeys = {
  notFullyScored: "results.reason.notFullyScored",
  notJudged: "results.reason.notJudged",
  pending: "results.reason.pending",
} as const;

const trajectoryLabelKeys = {
  fast: "results.trajectory.fast",
  flat: "results.trajectory.flat",
  steady: "results.trajectory.steady",
} as const;

/**
 * Whether a run can still produce the verdicts a candidate awaits. A run that
 * has ended (failed with its judging unfinished, cancelled or completed) never
 * will, so a candidate still awaiting one is not scored, not scoring: showing a
 * spinner for it would tell the Member work is under way when it has stopped.
 */
export function scoringInProgress(runStatus: string): boolean {
  return (
    runStatus === "queued" ||
    runStatus === "running" ||
    runStatus === "evaluating" ||
    runStatus === "partially_completed"
  );
}

function eligibilityKey(
  eligibility: SourcingResultsRowView["eligibility"],
  runStatus: string,
  fullyScored: boolean,
) {
  // S6 (PRO-305): a checklist survivor of a judgement-bearing version reads
  // "Scoring…" while awaiting its verdict, the same copy an eligible row
  // shows mid-evaluation.
  if (eligibility === "awaiting_judgement") {
    return scoringInProgress(runStatus)
      ? "results.status.scoring"
      : "results.status.scoringIncomplete";
  }
  if (eligibility === "eligible" && runStatus === "evaluating") {
    return fullyScored
      ? "results.status.scoredRunIncomplete"
      : "results.status.scoring";
  }
  if (eligibility === "eligible" && runStatus === "failed") {
    return fullyScored
      ? "results.status.scoredRunIncomplete"
      : "results.status.scoringIncomplete";
  }
  return eligibilityKeys[eligibility];
}

export function eligibilityText(
  t: Translate,
  eligibility: SourcingResultsRowView["eligibility"],
  runStatus: string,
  fullyScored: boolean,
): string {
  return t(eligibilityKey(eligibility, runStatus, fullyScored));
}

/**
 * Whether `CandidateStatus` reads "Scoring…" for this status, taking the same
 * inputs as `eligibilityText` so the icon beside the words cannot drift from
 * them.
 */
export function statusIsScoring(
  status: SourcingCandidateStatusView,
  runStatus: string,
  fullyScored: boolean,
): boolean {
  return (
    status.kind === "eligibility" &&
    eligibilityKey(status.eligibility, runStatus, fullyScored) ===
      "results.status.scoring"
  );
}

/**
 * PRO-327. A person this run found who already has a Candidacy on the Role.
 * The status names where that Candidacy came from -- another chat by its
 * title, or an earlier run of this same chat by its number -- and what it was
 * decided, as words, and links there. The decision is the Candidacy's, made
 * once; PRO-501 lets a card offer it here while it is undecided, saved on
 * the earlier row.
 */
export function AlsoInStatus({
  alsoIn,
  linked = true,
  roleId,
  t,
  threadId,
}: Readonly<{
  alsoIn: NonNullable<SourcingResultsRowView["alsoIn"]>;
  /** False inside a control that is itself the link's target, such as a
   * Focus list item: the words stay, the nested link goes. */
  linked?: boolean;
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
  const decision = t(alsoInDecisionKeys[alsoIn.decision]);
  const href = `/roles/${roleId}/sourcing?thread=${alsoIn.strategyId}` as Route;
  const link = (chunks: React.ReactNode) =>
    linked ? (
      <Link className="underline underline-offset-2" href={href}>
        {chunks}
      </Link>
    ) : (
      chunks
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

/**
 * PRO-357. The one status line for a candidate, from `candidateStatus`: the
 * decision when there is one, "Undecided · eligible" for an eligible row still
 * to decide, and only otherwise the Also-in or eligibility reading. Run-time
 * eligibility is never shown alone next to a decision.
 */
export function CandidateStatus({
  fullyScored,
  linked = true,
  roleId,
  runStatus,
  status,
  t,
  threadId,
}: Readonly<{
  fullyScored: boolean;
  linked?: boolean;
  roleId: string;
  runStatus: string;
  status: SourcingCandidateStatusView;
  t: Translate;
  threadId: string | null;
}>) {
  switch (status.kind) {
    case "approved":
      return (
        <>
          {status.reasonText === null
            ? t(candidateStatusKeys.approved)
            : t(candidateStatusKeys.approvedWithReason, {
                reason: status.reasonText,
              })}
        </>
      );
    case "rejected":
      return (
        <>
          {status.reasonText === null
            ? t(candidateStatusKeys.rejectedNoReason)
            : t(candidateStatusKeys.rejected, { reason: status.reasonText })}
        </>
      );
    case "undecided_eligible":
      return <>{t(candidateStatusKeys.undecidedEligible)}</>;
    case "also_in":
      return (
        <AlsoInStatus
          alsoIn={status.alsoIn}
          linked={linked}
          roleId={roleId}
          t={t}
          threadId={threadId}
        />
      );
    case "eligibility":
      return (
        <>{eligibilityText(t, status.eligibility, runStatus, fullyScored)}</>
      );
  }
}

export function matchText(t: Translate, row: SourcingResultsRowView): string {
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
export function scoreText(score: number): string {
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
export function matchOrScoreColumnKey(
  isChecklist: boolean,
): "results.columns.match" | "results.columns.score" {
  return isChecklist ? "results.columns.score" : "results.columns.match";
}

export function checklistScoreText(
  t: Translate,
  row: SourcingResultsRowView,
): string {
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
export const whyVerdictKey = {
  met: "results.why.verdict.met",
  not: "results.why.verdict.not",
  not_enough_evidence: "results.why.verdict.notEnoughEvidence",
  partly: "results.why.verdict.partly",
} as const satisfies Record<SourcingProfileJudgementVerdict, string>;

export const whyBadgeVariant = {
  fail: "destructive",
  near: "warning",
  pass: "success",
  pending_judgement: "outline",
  unverified: "outline",
} as const satisfies Record<SourcingChecklistRequirementStatus, string>;

export const whyStatusKey = {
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

/** PRO-313: the words for each funding stage by its stored token, as a literal
 * table so the locale-catalog lint rule can verify every key. */
const fundingStageKey = {
  pre_seed: "results.why.stages.pre_seed",
  seed: "results.why.stages.seed",
  series_a: "results.why.stages.series_a",
  series_b: "results.why.stages.series_b",
  series_c: "results.why.stages.series_c",
  series_d: "results.why.stages.series_d",
  series_e: "results.why.stages.series_e",
  series_f: "results.why.stages.series_f",
  series_g: "results.why.stages.series_g",
  series_h: "results.why.stages.series_h",
  growth: "results.why.stages.growth",
  ipo: "results.why.stages.ipo",
} as const;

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
export function whyDetails(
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
              stage: t(fundingStageKey[roundStage]),
            }),
      );
    } else {
      details.push(
        roundStage === null
          ? t("results.why.raisedUntyped", { date })
          : t("results.why.raisedStage", {
              date,
              stage: t(fundingStageKey[roundStage]),
            }),
      );
    }
  } else if (evidence.companyStage !== null) {
    const stage = t(fundingStageKey[evidence.companyStage]);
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

type ChecklistRequirementEvidence =
  SourcingChecklistEvidence["requirements"][number];

/**
 * One requirement as words: the sentence naming its label and status, and the
 * caption beneath it. A judged requirement names the judge's verdict and shows
 * its one-sentence explanation. A requirement the judge never resolved reads
 * "Not judged" on a not-fully-scored row and "Scoring…" otherwise. A
 * requirement an `employer_definition` branch decided carries a growth figure
 * and whether it was measured while the person was there or against today's
 * snapshot; the chip and the Focus list read the same figures.
 */
function requirementReading(
  t: Translate,
  format: Format,
  row: SourcingResultsRowView,
  item: ChecklistRequirementEvidence,
  label: string,
  currentYear: number,
  scoringEnded: boolean,
): Readonly<{ text: string; caption: string | null }> {
  if (item.judgement !== null) {
    return {
      text: t("results.why.chip", {
        label,
        status: t(whyVerdictKey[item.judgement.verdict]),
      }),
      caption: item.judgement.explanation,
    };
  }
  const status =
    item.status === "pending_judgement" && (row.notFullyScored || scoringEnded)
      ? t("results.why.notJudged")
      : t(whyStatusKey[item.status]);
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
  return { text, caption: details.length === 0 ? null : details.join(" · ") };
}

/**
 * PRO-489. The requirements a near-miss row falls short of, each as the Why
 * chip reads it (label and status, or the judge's verdict), in the checklist's
 * own order. Empty for a row with no checklist evidence or one that met every
 * requirement it was checked against.
 */
export function shortfallReadings(
  t: Translate,
  format: Format,
  row: SourcingResultsRowView,
  requirementLabels: Readonly<Record<string, string>>,
): string[] {
  if (row.checklistEvidence === null) return [];
  const currentYear = new Date().getUTCFullYear();
  return row.checklistEvidence.requirements
    .filter((item) => item.status === "near" || item.status === "fail")
    .map(
      (item) =>
        requirementReading(
          t,
          format,
          row,
          item,
          requirementLabels[item.id] ?? item.id,
          currentYear,
          false,
        ).text,
    );
}

/**
 * The requirements a near-miss row could not be decided on, by label, in the
 * checklist's own order, split by why. A requirement the judge read the profile
 * for and could not decide is one the profile does not say enough about; a code
 * rule left unverified lacked the data to be checked (an employer's facts that
 * were never fetched, an employment history cut short), which says nothing
 * about the profile. Neither is a shortfall, but the Member needs each open
 * requirement named, in words that are true of it, to decide the person.
 */
export function unconfirmedLabels(
  row: SourcingResultsRowView,
  requirementLabels: Readonly<Record<string, string>>,
): Readonly<{ unchecked: string[]; undecided: string[] }> {
  const open = (row.checklistEvidence?.requirements ?? []).filter(
    (item) => item.status === "unverified",
  );
  const label = (item: (typeof open)[number]) =>
    requirementLabels[item.id] ?? item.id;
  return {
    unchecked: open.filter((item) => item.judgement === null).map(label),
    undecided: open.filter((item) => item.judgement !== null).map(label),
  };
}

type RowCriterion = SourcingResultsReviewRowView["criteria"][number];

/** PRO-347. What a judged requirement's verdict carries beyond the judge's own
 * word: the Member's stored correction, or the one being drafted. Null for a
 * requirement the judge did not decide or whose criterion the facet read did
 * not carry. */
function criterionCorrectionOf(
  row: SourcingResultsRowView,
  item: ChecklistRequirementEvidence,
  corrections: RowCriterionCorrections | undefined,
): Readonly<{
  criterion: RowCriterion;
  stored: RowCriterion["correction"];
  draft: CriterionCorrectionDraft | undefined;
  editable: boolean;
}> | null {
  if (item.judgement === null) return null;
  const criterion = row.review?.criteria.find(
    (candidate) =>
      candidate.role === "requirement" && candidate.requirementId === item.id,
  );
  if (criterion === undefined) return null;
  return {
    criterion,
    stored: criterion.correction ?? null,
    draft: corrections?.drafts.get(criterion.criterionEvaluationId),
    editable: corrections?.editable === true && criterion.judgeVerdict !== null,
  };
}

/** PRO-347. The words a correction reads in, beside a verdict: the stored
 * one, or else the chosen one not yet sent, and "Disagree" while the row can
 * still be decided. Shared by the Why chips and the Focus checklist list. */
function CriterionCorrectionBadges({
  corrections,
  correction,
  label,
  t,
}: Readonly<{
  corrections: RowCriterionCorrections | undefined;
  correction: NonNullable<ReturnType<typeof criterionCorrectionOf>>;
  label: string;
  t: Translate;
}>) {
  const { criterion, draft, editable, stored } = correction;
  return (
    <>
      {stored === null ? null : (
        <Badge variant="outline">
          {t("results.why.correction.stored", {
            verdict: t(whyVerdictKey[stored.humanVerdict]),
          })}
        </Badge>
      )}
      {stored !== null || draft === undefined ? null : (
        <Badge variant="outline">
          {t("results.why.correction.chosen", {
            verdict: t(whyVerdictKey[draft.humanVerdict]),
          })}
        </Badge>
      )}
      {editable && criterion.judgeVerdict !== null ? (
        <CriterionVerdictPopover
          criterionEvaluationId={criterion.criterionEvaluationId}
          draft={draft ?? null}
          judgeVerdict={criterion.judgeVerdict}
          label={label}
          onChange={(next) =>
            corrections?.onChange(criterion.criterionEvaluationId, next)
          }
        />
      ) : null}
    </>
  );
}

/** PRO-347. The note stored with a correction, in words. */
function CriterionCorrectionNote({
  correction,
  t,
}: Readonly<{
  correction: NonNullable<ReturnType<typeof criterionCorrectionOf>>;
  t: Translate;
}>) {
  const note = correction.stored?.note ?? null;
  return note === null ? null : (
    <p className="type-caption text-muted-foreground">
      {t("results.why.correction.storedNote", { note })}
    </p>
  );
}

/** S1 (PRO-300). One chip per requirement, never colour alone: the badge
 * variant is a supplementary visual cue, but the label and status word are
 * both plain text a screen reader announces the same way a sighted Member
 * reads them. A requirement id the current strategy no longer carries (it
 * was removed or renamed since this row was searched) falls back to the raw
 * id rather than failing the whole row. */
export function WhyChips({
  corrections,
  requirementLabels,
  row,
  runStatus,
  t,
}: Readonly<{
  /** PRO-347. Where a Member's disagreement with a verdict is held until the
   * decision is sent; absent where the chips are read-only. */
  corrections?: RowCriterionCorrections;
  requirementLabels: Readonly<Record<string, string>>;
  row: SourcingResultsRowView;
  /** The run's status. A run that has ended leaves no "Scoring…" chip: the
   * status line says the row was not scored. */
  runStatus?: string;
  t: Translate;
}>) {
  const format = useFormatter();
  // S6 (PRO-305): a survivor awaiting the AI judge carries no stored
  // evidence yet -- one "Scoring…" chip stands in for the whole row.
  if (row.checklistEvidence === null) {
    return row.scoringState === "pending" &&
      (runStatus === undefined || scoringInProgress(runStatus)) ? (
      <ul className="flex flex-wrap gap-1.5">
        <li>
          <Badge variant="outline">{t("results.why.pending")}</Badge>
        </li>
      </ul>
    ) : null;
  }
  const currentYear = new Date().getUTCFullYear();
  const scoringEnded = runStatus !== undefined && !scoringInProgress(runStatus);
  return (
    <ul className="flex flex-wrap gap-1.5">
      {row.checklistEvidence.requirements.map((item) => {
        const reading = requirementReading(
          t,
          format,
          row,
          item,
          requirementLabels[item.id] ?? item.id,
          currentYear,
          scoringEnded,
        );
        const label = requirementLabels[item.id] ?? item.id;
        const correction = criterionCorrectionOf(row, item, corrections);
        return (
          <li className="max-w-full space-y-0.5" key={item.id}>
            <div className="flex flex-wrap items-center gap-1">
              <Badge variant={whyBadgeVariant[item.status]}>
                {reading.text}
              </Badge>
              {correction === null ? null : (
                <CriterionCorrectionBadges
                  correction={correction}
                  corrections={corrections}
                  label={label}
                  t={t}
                />
              )}
            </div>
            {reading.caption === null ? null : (
              <p className="type-caption text-muted-foreground">
                {reading.caption}
              </p>
            )}
            {correction === null ? null : (
              <CriterionCorrectionNote correction={correction} t={t} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

const requirementIcons = {
  fail: { Icon: CircleXIcon, className: "text-destructive" },
  near: { Icon: CircleDotIcon, className: "text-warning" },
  pass: { Icon: CircleCheckIcon, className: "text-success" },
  pending_judgement: {
    Icon: LoaderCircleIcon,
    className: "text-muted-foreground animate-spin motion-reduce:animate-none",
  },
  unverified: { Icon: CircleHelpIcon, className: "text-muted-foreground" },
} as const satisfies Record<
  SourcingChecklistRequirementStatus,
  Readonly<{ Icon: LucideIcon; className: string }>
>;

/**
 * PRO-370. The Focus detail pane's "Against your checklist": the same readings
 * as `WhyChips`, one line per requirement, each led by an icon of its own
 * shape so the status never rests on colour. The icon is decorative; the words
 * say Met, Near, Not met, Not known or Scoring.
 */
export function ChecklistEvidenceList({
  corrections,
  requirementLabels,
  row,
  runStatus,
  t,
}: Readonly<{
  /** PRO-347. Held verdict corrections, as for the Why chips. */
  corrections?: RowCriterionCorrections;
  requirementLabels: Readonly<Record<string, string>>;
  row: SourcingResultsRowView;
  /** The run's status. A run that has ended leaves no spinning "Scoring…"
   * line: the status line says the row was not scored. */
  runStatus?: string;
  t: Translate;
}>) {
  const format = useFormatter();
  if (row.checklistEvidence === null) {
    if (row.scoringState !== "pending") return null;
    if (runStatus !== undefined && !scoringInProgress(runStatus)) return null;
    const { Icon, className } = requirementIcons.pending_judgement;
    return (
      <ul className="space-y-2">
        <li className="flex items-start gap-2">
          <Icon
            aria-hidden="true"
            className={cn("mt-0.5 size-4 shrink-0", className)}
          />
          <span>{t("results.why.pending")}</span>
        </li>
      </ul>
    );
  }
  const currentYear = new Date().getUTCFullYear();
  const scoringEnded = runStatus !== undefined && !scoringInProgress(runStatus);
  return (
    <ul className="space-y-2">
      {row.checklistEvidence.requirements.map((item) => {
        const reading = requirementReading(
          t,
          format,
          row,
          item,
          requirementLabels[item.id] ?? item.id,
          currentYear,
          scoringEnded,
        );
        // A verdict that will never come is not spinning: it reads Not judged
        // with the shape of "not known".
        const { Icon, className } =
          item.status === "pending_judgement" &&
          (row.notFullyScored || scoringEnded)
            ? requirementIcons.unverified
            : requirementIcons[item.status];
        const label = requirementLabels[item.id] ?? item.id;
        const correction = criterionCorrectionOf(row, item, corrections);
        return (
          <li className="flex items-start gap-2" key={item.id}>
            <Icon
              aria-hidden="true"
              className={cn("mt-0.5 size-4 shrink-0", className)}
            />
            <div className="min-w-0 break-words">
              <p>{reading.text}</p>
              {correction === null ||
              (correction.stored === null &&
                correction.draft === undefined &&
                !correction.editable) ? null : (
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <CriterionCorrectionBadges
                    correction={correction}
                    corrections={corrections}
                    label={label}
                    t={t}
                  />
                </div>
              )}
              {reading.caption === null ? null : (
                <p className="type-caption text-muted-foreground">
                  {reading.caption}
                </p>
              )}
              {correction === null ? null : (
                <CriterionCorrectionNote correction={correction} t={t} />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const candidateStatusIcons = {
  also_in: CircleMinusIcon,
  approved: CircleCheckIcon,
  eligibility: CircleAlertIcon,
  rejected: CircleXIcon,
  undecided_eligible: CircleDashedIcon,
} as const satisfies Record<SourcingCandidateStatusView["kind"], LucideIcon>;

const candidateStatusIconClassNames = {
  also_in: "text-muted-foreground",
  approved: "text-success",
  eligibility: "text-muted-foreground",
  rejected: "text-destructive",
  undecided_eligible: "text-muted-foreground",
} as const satisfies Record<SourcingCandidateStatusView["kind"], string>;

/** PRO-370. The decorative shape beside a `CandidateStatus` line; the words
 * carry the meaning. */
export function CandidateStatusIcon({
  scoring = false,
  status,
}: Readonly<{
  /** The line beside the icon reads "Scoring…"; see `statusIsScoring`. */
  scoring?: boolean;
  status: SourcingCandidateStatusView;
}>) {
  if (scoring) {
    return (
      <LoaderCircleIcon
        aria-hidden="true"
        className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
      />
    );
  }
  const Icon = candidateStatusIcons[status.kind];
  return (
    <Icon
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0",
        candidateStatusIconClassNames[status.kind],
      )}
    />
  );
}

/** A row without saved Tier evidence may still be evaluating, may be
 * ineligible, or may be missing a complete evaluation. */
export function unscoredKind(
  row: SourcingResultsRowView,
  runStatus: string,
): "notFullyScored" | "notJudged" | "pending" {
  if (row.eligibility !== "eligible") return "notJudged";
  return runStatus === "evaluating" ? "pending" : "notFullyScored";
}

export function tierText(
  t: Translate,
  row: SourcingResultsRowView,
  runStatus: string,
): string {
  return row.tier === null
    ? row.fullyScored && row.evaluationKind === "not_ranked"
      ? t("results.match.notRanked")
      : t(tierUnscoredKeys[unscoredKind(row, runStatus)])
    : t("results.tier.value", { tier: row.tier });
}

export function reasonText(
  t: Translate,
  row: SourcingResultsRowView,
  runStatus: string,
): string {
  return (
    row.rankingReason ?? t(reasonUnscoredKeys[unscoredKind(row, runStatus)])
  );
}

/** One decimal place, e.g. "2.9" -- `results.trajectory.detail` and
 * `results.tenure.average` interpolate this as plain text, not an ICU
 * `{years, number}` placeholder, so the rounding happens here. */
export function monthsToYearsText(months: number): string {
  return (Math.round((months / 12) * 10) / 10).toFixed(1);
}

export function trajectoryText(
  t: Translate,
  row: SourcingResultsRowView,
): string {
  if (
    row.trajectory.label === "unknown" ||
    row.trajectory.spanMonths === null
  ) {
    return t("results.trajectory.unknown");
  }
  const label = t(trajectoryLabelKeys[row.trajectory.label]);
  const detail = t("results.trajectory.detail", {
    promotions: row.trajectory.promotions,
    years: monthsToYearsText(row.trajectory.spanMonths),
  });
  return `${label}${detail}`;
}

export function tenureText(t: Translate, row: SourcingResultsRowView): string {
  if (row.tenure.averageMonths === null) return t("results.tenure.unknown");
  return t("results.tenure.average", {
    years: monthsToYearsText(row.tenure.averageMonths),
  });
}
