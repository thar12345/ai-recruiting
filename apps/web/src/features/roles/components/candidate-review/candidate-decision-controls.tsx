"use client";

import {
  useCallback,
  useEffect,
  useRef,
  type ReactNode,
  type Ref,
} from "react";

import Link from "next/link";
import type { Route } from "next";
import { useFormatter, useTranslations } from "next-intl";
import { CircleAlertIcon, CircleCheckIcon, CircleXIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import {
  candidateDecisionShownAtValue,
  duplicatePackDecisionFields,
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

import { CandidateDecisionDialog } from "./candidate-decision-dialog";
import { useCandidateDecisionRefusalCopy } from "./candidate-decision-refusal";
import {
  useCandidateDecisionSaves,
  type CandidateDecisionRefusal,
  type CandidateDecisionSaveKind,
  type CandidateDecisionVariant,
} from "./candidate-decision-saves";

/** PRO-527. What lets a decided row be changed to the other decision: the
 * decision it stands on and the Candidacy lock version, as the database named
 * them. Absent when the database says the decision cannot be changed now. */
export type CandidateDecisionSwitchOffer = Readonly<{
  action: "approve" | "reject";
  candidacyLockVersion: string;
  reviewActionId: string;
}>;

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
  /** PRO-527. Where the row is decided, the way to change that decision. */
  decisionSwitch?: CandidateDecisionSwitchOffer | null | undefined;
  /** Called once, as the Member confirms a decision, with the row's id. The
   * decision is already shown and queued to save by then (PRO-430), so a
   * caller that moves on to the next candidate does not wait for the server. */
  onConfirm?: ((resultId: string) => void) | undefined;
  /** Replaces "Approve" on the trigger where the approval also moves on to
   * the next candidate. The dialog's own buttons keep their names. */
  approveLabel?: string | undefined;
  /** The two triggers, for a keyboard shortcut that presses them. */
  approveTriggerRef?: Ref<HTMLButtonElement> | undefined;
  rejectTriggerRef?: Ref<HTMLButtonElement> | undefined;
  /** PRO-371. Keyboard hints printed after each trigger's label. */
  approveHint?: ReactNode;
  rejectHint?: ReactNode;
}>;

/**
 * The stored decision as words and a shape, never colour alone: the badge
 * names it with the same sentence the candidate status reads, the reason and
 * note ride inside it, and the caption says who decided and when.
 */
export function CandidateDecisionBadge({
  decision,
}: Readonly<{ decision: SourcingResultsDecisionView }>): ReactNode {
  const t = useTranslations("Product.Role.sourcing.results.decision");
  const tStatus = useTranslations(
    "Product.Role.sourcing.results.candidateStatus",
  );
  const format = useFormatter();
  const approved = decision.action === "approve";
  const reason =
    decision.reasonText === null || decision.note === null
      ? decision.reasonText
      : t("reasonWithNote", {
          reason: decision.reasonText,
          note: decision.note,
        });
  return (
    <div className="space-y-1">
      <Badge
        className="h-auto max-w-full rounded-xl py-0.5 text-left whitespace-normal"
        size="lg"
        variant={approved ? "success" : "destructive"}
      >
        {approved ? (
          <CircleCheckIcon aria-hidden="true" data-icon="inline-start" />
        ) : (
          <CircleXIcon aria-hidden="true" data-icon="inline-start" />
        )}
        {approved
          ? reason === null
            ? tStatus("approved")
            : tStatus("approvedWithReason", { reason })
          : reason === null
            ? tStatus("rejectedNoReason")
            : tStatus("rejected", { reason })}
      </Badge>
      <p className="type-body text-muted-foreground">
        {t("byMemberOn", {
          name: decision.actorDisplayName ?? t("unknownMember"),
          date: format.dateTime(new Date(decision.occurredAt), "shortDate"),
        })}
      </p>
    </div>
  );
}

/**
 * What the server said when it did not record a decision the Member confirmed:
 * the candidate is undecided again, and this says why. Only an uncertain
 * outcome offers Retry, which repeats the same request under the same key so
 * it cannot record twice; any other refusal is settled, and confirming again
 * is a new decision.
 */
function CandidateDecisionRefusalAlert({
  newestRunHref,
  onRetry,
  refusal,
  region,
}: Readonly<{
  newestRunHref: Route;
  onRetry: () => void;
  refusal: CandidateDecisionRefusal;
  /** Where focus goes when the refusal replaces the decision it follows. */
  region: Ref<HTMLDivElement>;
}>): ReactNode {
  const copy = useCandidateDecisionRefusalCopy(refusal.variant, refusal.kind);
  return (
    <Alert ref={region} tabIndex={-1} variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{copy.title}</AlertTitle>
      <AlertDescription>
        {copy.describe(refusal)}
        {refusal.variant === "approve" &&
        refusal.kind === "decide" &&
        refusal.code === "superseded" ? (
          <span className="block">
            <Link className="underline underline-offset-2" href={newestRunHref}>
              {copy.supersededLink}
            </Link>
          </span>
        ) : null}
        {refusal.code === "unavailable" ? (
          <span className="mt-2 block">
            <Button onClick={onRetry} size="sm" type="button" variant="outline">
              {copy.retry}
            </Button>
          </span>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/**
 * Approve and Reject for one reviewable results row, or the decision in their
 * place. The commands stay the authority, but the decision is shown the moment
 * the Member confirms it (PRO-430): the controls hand the request to the
 * queue in `CandidateDecisionSavesProvider`, which saves decisions one at a
 * time. If the server refuses it, the controls come back with the reason.
 */
export function CandidateDecisionControls({
  row,
  roleId,
  runId,
  reasons,
  presentation,
  corrections = [],
  decisionSwitch = null,
  onConfirm,
  approveHint,
  approveLabel,
  approveTriggerRef,
  rejectHint,
  rejectTriggerRef,
}: CandidateDecisionControlsProps): ReactNode {
  const saves = useCandidateDecisionSaves();
  const tDecision = useTranslations("Product.Role.sourcing.results.decision");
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
  const decisionRegion = useRef<HTMLDivElement | null>(null);
  // Set when the Member confirms, so focus follows the controls they used to
  // the decision that replaces them, and not for one the page already stored.
  const focusDecision = useRef(false);
  const decided = saves.decisionFor(row.resultId);
  const decidedHere = saves.decidedIds.has(row.resultId);
  const refusal = saves.refusalFor(row.resultId);
  const newestRunHref = `/roles/${roleId}/candidates` as Route;

  // A refusal that turns the decision back into controls takes away the element
  // that had focus, so focus moves to what says why. A Member who has gone
  // elsewhere keeps their place.
  const alertRegion = useRef<HTMLDivElement | null>(null);
  const refused = refusal !== null;
  const wasRefused = useRef(refused);
  useEffect(() => {
    const lost =
      document.activeElement === null ||
      document.activeElement === document.body;
    if (refused && !wasRefused.current && lost) alertRegion.current?.focus();
    wasRefused.current = refused;
  }, [refused]);

  useEffect(() => {
    // The controls the Member just used are gone; keep their place.
    if (decided !== null && focusDecision.current) {
      focusDecision.current = false;
      decisionRegion.current?.focus();
    }
  }, [decided]);

  const confirm =
    (variant: CandidateDecisionVariant, kind: CandidateDecisionSaveKind) =>
    (request: FormData, optimistic: SourcingResultsDecisionView) => {
      focusDecision.current = true;
      saves.submit({
        kind,
        optimistic,
        request,
        resultId: row.resultId,
        variant,
      });
      // Changing a decision does not move the Member on to the next candidate.
      if (kind === "decide") onConfirm?.(row.resultId);
    };

  if (decided !== null) {
    // The stored decision can be changed to the other one while the database
    // says so, the page shows that same decision and no save of it is in flight.
    const switchFrom =
      decisionSwitch !== null &&
      row.candidacyId !== null &&
      decided.action === decisionSwitch.action &&
      !saves.switchBlocked(row.resultId)
        ? decisionSwitch
        : null;
    const switchTo = switchFrom?.action === "approve" ? "reject" : "approve";
    const switchLabel =
      switchTo === "approve"
        ? tDecision("switch.toApproved")
        : tDecision("switch.toRejected");
    return (
      <div className="space-y-2">
        <div
          ref={decisionRegion}
          role={decidedHere ? "status" : undefined}
          tabIndex={decidedHere ? -1 : undefined}
        >
          <CandidateDecisionBadge decision={decided} />
        </div>
        {refusal === null ? null : (
          <CandidateDecisionRefusalAlert
            newestRunHref={newestRunHref}
            onRetry={() => saves.retry(row.resultId)}
            refusal={refusal}
            region={alertRegion}
          />
        )}
        {switchFrom === null || row.candidacyId === null ? null : (
          <CandidateDecisionDialog
            actor={saves.actor}
            common={{
              roleId,
              runId: row.decisionRow?.runId ?? runId,
              resultId: row.decisionRow?.resultId ?? row.resultId,
              candidacyId: row.candidacyId,
              profileSnapshotId: row.profileSnapshotId,
              strategyVersionId: row.strategyVersionId,
              expectedLockVersion: switchFrom.candidacyLockVersion,
              expectedReviewActionId: switchFrom.reviewActionId,
              [criterionCorrectionsField]:
                serializeCriterionCorrections(corrections),
              ...(row.decisionRow !== null && presentation.kind === "pack_panel"
                ? {
                    [duplicatePackDecisionFields.packId]: runId,
                    [duplicatePackDecisionFields.resultId]: row.resultId,
                  }
                : {}),
              ...contextFields,
            }}
            onConfirm={confirm(switchTo, "switch")}
            reasons={reasons}
            readShownAt={readShownAt}
            seed={
              refusal?.kind === "switch" && refusal.variant === switchTo
                ? refusal.request
                : undefined
            }
            switching
            triggerLabel={switchLabel}
            triggerSize="sm"
            variant={switchTo}
          />
        )}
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

  // PRO-501: a duplicate is decided on the earlier row that holds its
  // Candidacy; the save stays keyed to this card's own row.
  const common = {
    roleId,
    runId: row.decisionRow?.runId ?? runId,
    resultId: row.decisionRow?.resultId ?? row.resultId,
    candidacyId: row.candidacyId,
    profileSnapshotId: row.profileSnapshotId,
    strategyVersionId: row.strategyVersionId,
    expectedLockVersion: row.candidacyLockVersion,
    expectedReviewDisposition: row.reviewDisposition,
    [criterionCorrectionsField]: serializeCriterionCorrections(corrections),
    ...(row.decisionRow !== null && presentation.kind === "pack_panel"
      ? {
          [duplicatePackDecisionFields.packId]: runId,
          [duplicatePackDecisionFields.resultId]: row.resultId,
        }
      : {}),
    ...contextFields,
  };
  return (
    <div className="space-y-2">
      {refusal === null ? null : (
        <CandidateDecisionRefusalAlert
          newestRunHref={newestRunHref}
          onRetry={() => saves.retry(row.resultId)}
          refusal={refusal}
          region={alertRegion}
        />
      )}
      <div className="flex flex-wrap items-start gap-2">
        <CandidateDecisionDialog
          actor={saves.actor}
          common={common}
          onConfirm={confirm("approve", "decide")}
          readShownAt={readShownAt}
          triggerHint={approveHint}
          triggerLabel={approveLabel}
          seed={refusal?.variant === "approve" ? refusal.request : undefined}
          triggerRef={approveTriggerRef}
          triggerSize="sm"
          variant="approve"
        />
        <CandidateDecisionDialog
          actor={saves.actor}
          common={common}
          onConfirm={confirm("reject", "decide")}
          reasons={reasons}
          readShownAt={readShownAt}
          triggerHint={rejectHint}
          seed={refusal?.variant === "reject" ? refusal.request : undefined}
          triggerRef={rejectTriggerRef}
          triggerSize="sm"
          variant="reject"
        />
      </div>
    </div>
  );
}
