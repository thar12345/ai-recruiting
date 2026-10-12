"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { Route } from "next";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";

import {
  candidateDecisionShownAtValue,
  toCandidateDecisionPresentationFields,
} from "@/features/roles/candidate-decision-context";
import {
  criterionCorrectionsField,
  serializeCriterionCorrections,
  type CriterionCorrectionDraft,
} from "@/features/roles/criterion-verdict-corrections";
import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsDecisionView,
  SourcingResultsReviewRowView,
  SourcingResultsReviewRunView,
} from "@/features/roles/sourcing-results-view-model";

import { CandidateDecisionDialog } from "../candidate-decision-dialog";

export type CandidateDecisionControlsProps = Readonly<{
  row: SourcingResultsReviewRowView;
  roleId: string;
  runId: string;
  reasons: SourcingResultsReviewRunView["rejectionReasons"];
  /** PRO-344. Where this row sits in the list the Member is looking at,
   * stored beside the decision. */
  presentation: SourcingResultsDecisionPresentation;
  /** PRO-347. The verdicts the Member disagreed with on this row's chips,
   * sent with Approve or Reject. */
  corrections?: readonly CriterionCorrectionDraft[];
  /** PRO-331 passes the thread so the superseded link lands on the chat. */
  threadId?: string | null;
  /** Called once with the stored decision after a confirmed save. The action
   * revalidates the Role's layout, so the page refreshes itself; an extra
   * `router.refresh()` here duplicated that round trip and could hold a later
   * lost response on "Saving". */
  onDecided?: ((decision: SourcingResultsDecisionView) => void) | undefined;
}>;

/**
 * The stored decision as words, never colour alone: the badge names it, the
 * saved reason and note follow, and the caption says who decided and when.
 */
export function CandidateDecisionBadge({
  decision,
}: Readonly<{ decision: SourcingResultsDecisionView }>): ReactNode {
  const t = useTranslations("Product.Role.sourcing.results.decision");
  const format = useFormatter();
  const approved = decision.action === "approve";
  return (
    <div className="space-y-1">
      <Badge variant={approved ? "success" : "destructive"}>
        {approved ? t("approved") : t("rejected")}
      </Badge>
      {decision.reasonText === null ? null : (
        <p className="type-caption break-words">
          {decision.note === null
            ? decision.reasonText
            : t("reasonWithNote", {
                reason: decision.reasonText,
                note: decision.note,
              })}
        </p>
      )}
      <p className="type-caption text-muted-foreground">
        {t("byMemberOn", {
          name: decision.actorDisplayName ?? t("unknownMember"),
          date: format.dateTime(new Date(decision.occurredAt), "shortDate"),
        })}
      </p>
    </div>
  );
}

/**
 * Approve and Reject for one reviewable results row, or the stored decision in
 * their place. The commands stay the authority: every refusal is rendered, and
 * a confirmed save shows the receipt without navigating away.
 */
export function CandidateDecisionControls({
  row,
  roleId,
  runId,
  reasons,
  presentation,
  corrections = [],
  threadId = null,
  onDecided,
}: CandidateDecisionControlsProps): ReactNode {
  // The browser's clock when this row appeared, for the dwell the action
  // computes. It is read when a decision is submitted, never during render.
  const shownAt = useRef<number | null>(null);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);
  const readShownAt = useCallback(
    () => candidateDecisionShownAtValue(shownAt.current),
    [],
  );
  const contextFields = toCandidateDecisionPresentationFields(presentation);
  const [decidedHere, setDecidedHere] =
    useState<SourcingResultsDecisionView | null>(null);
  const [isApproving, setIsApproving] = useState(false);
  const [isRejecting, setIsRejecting] = useState(false);
  const decisionRegion = useRef<HTMLDivElement | null>(null);
  const decided = decidedHere ?? row.decision;

  useEffect(() => {
    // The controls the Member just used are gone; keep their place.
    if (decidedHere !== null) decisionRegion.current?.focus();
  }, [decidedHere]);

  if (decided !== null) {
    return (
      <div
        ref={decisionRegion}
        role={decidedHere === null ? undefined : "status"}
        tabIndex={decidedHere === null ? undefined : -1}
      >
        <CandidateDecisionBadge decision={decided} />
      </div>
    );
  }
  if (
    !row.reviewable ||
    row.candidacyId === null ||
    row.candidacyLockVersion === null ||
    (row.reviewDisposition !== "pending" && row.reviewDisposition !== "skipped")
  )
    return null;

  const newestRunHref = (
    threadId === null
      ? `/roles/${roleId}/sourcing`
      : `/roles/${roleId}/sourcing?thread=${threadId}`
  ) as Route;
  const common = {
    roleId,
    runId,
    resultId: row.resultId,
    candidacyId: row.candidacyId,
    profileSnapshotId: row.profileSnapshotId,
    strategyVersionId: row.strategyVersionId,
    expectedLockVersion: row.candidacyLockVersion,
    expectedReviewDisposition: row.reviewDisposition,
    [criterionCorrectionsField]: serializeCriterionCorrections(corrections),
    ...contextFields,
  };
  const recorded = (decision: SourcingResultsDecisionView) => {
    setDecidedHere(decision);
    onDecided?.(decision);
  };

  return (
    <div className="flex flex-wrap items-start gap-2">
      <CandidateDecisionDialog
        common={common}
        disabled={isRejecting}
        newestRunHref={newestRunHref}
        onPending={setIsApproving}
        onRecorded={recorded}
        readShownAt={readShownAt}
        triggerSize="sm"
        variant="approve"
      />
      <CandidateDecisionDialog
        common={common}
        disabled={isApproving}
        onPending={setIsRejecting}
        onRecorded={recorded}
        reasons={reasons}
        readShownAt={readShownAt}
        triggerSize="sm"
        variant="reject"
      />
    </div>
  );
}
