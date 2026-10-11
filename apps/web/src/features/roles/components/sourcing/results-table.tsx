import { UsersIcon } from "lucide-react";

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

import {
  toSourcingResultsDecisionPresentation,
  type SourcingResultsDecisionView,
  type SourcingResultsPageQuery,
  type SourcingResultsReviewRunView,
  type SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

import { CandidateDecisionControls } from "./candidate-decision-controls";
import { useCriterionCorrections } from "./use-criterion-corrections";
import { currentRoleText } from "./sourcing-current-role-text";
import {
  AlsoInStatus,
  checklistScoreText,
  eligibilityText,
  matchOrScoreColumnKey,
  matchText,
  reasonText,
  tenureText,
  tierText,
  trajectoryText,
  WhyChips,
  type Translate,
} from "./results-evidence";
import { hasActiveResultsFilters } from "./results-filters";

export function ResultsEmptyCard({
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

/**
 * The loaded run's rows as the responsive results table, or the empty state
 * when the page has none. Everything around it (summary, tabs, filters and
 * pagination) is the shell's, so a second presentation of the same page can
 * share them.
 */
export function ResultsTable({
  query,
  roleId,
  t,
  threadId,
  view,
  requirementLabels,
  review,
  onDecided,
}: Readonly<{
  query: SourcingResultsPageQuery;
  roleId: string;
  t: Translate;
  threadId: string | null;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  requirementLabels: Readonly<Record<string, string>>;
  /** PRO-329: the run's review state, null when it could not be read -- the
   * Decision column then keeps its header and offers no control. */
  review: SourcingResultsReviewRunView | null;
  /** Called once with the stored decision after a confirmed save. The page
   * itself needs no refresh: the action revalidates the Role's layout and its
   * response carries the fresh tree. */
  onDecided?: ((decision: SourcingResultsDecisionView) => void) | undefined;
}>) {
  // Judgement-only reasons are absent in signal-only runs; deterministic Tier
  // is still real saved evaluation evidence and remains visible.
  const hasJudgement = view.run.judgementCriteriaCount > 0;
  const isChecklist = view.run.kind === "checklist";
  const criterionCorrections = useCriterionCorrections();

  return view.rows.length === 0 ? (
    <ResultsEmptyCard
      description={
        view.pagination.totalCount === 0 &&
        hasActiveResultsFilters(query, isChecklist)
          ? t("results.filters.noMatchesDescription")
          : isChecklist
            ? t("results.band.emptyDescription")
            : t("results.emptyAfterRunDescription")
      }
      title={
        view.pagination.totalCount === 0 &&
        hasActiveResultsFilters(query, isChecklist)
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
          <TableHead
            className="min-w-44 whitespace-normal"
            role="columnheader"
            scope="col"
          >
            {t("results.columns.decision")}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody className="block @2xl/results:table-row-group" role="rowgroup">
        {view.rows.map((row, index) => {
          // A row with a stored decision always shows it; otherwise the
          // controls appear only where the commands would accept them.
          const decisionContent =
            review !== null &&
            row.review !== null &&
            (row.review.decision !== null || row.review.reviewable) ? (
              <CandidateDecisionControls
                corrections={criterionCorrections.draftsOf(row)}
                onDecided={(decision) => {
                  criterionCorrections.markDecided(row.resultId);
                  onDecided?.(decision);
                }}
                presentation={toSourcingResultsDecisionPresentation(
                  query,
                  view.pagination,
                  index + 1,
                )}
                reasons={review.rejectionReasons}
                roleId={roleId}
                row={row.review}
                runId={view.run.id}
                threadId={threadId}
              />
            ) : null;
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
                {isChecklist ? checklistScoreText(t, row) : matchText(t, row)}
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
                    corrections={criterionCorrections.forRow(row)}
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
              <TableCell
                className="block whitespace-normal @2xl/results:table-cell"
                role="cell"
              >
                {decisionContent === null ? null : (
                  <>
                    <span className="sr-only @2xl/results:hidden">
                      {t("results.columns.decision")}
                    </span>
                    {decisionContent}
                  </>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
