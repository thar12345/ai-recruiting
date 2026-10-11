"use client";

import {
  useActionState,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import Link from "next/link";
import type { Route } from "next";
import { unstable_rethrow } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { approveCandidateFromResultsAction } from "@/features/roles/candidate-decision-actions";
import {
  candidateDecisionShownAtValue,
  toCandidateDecisionPresentationFields,
} from "@/features/roles/candidate-decision-context";
import {
  idleCandidateDecisionActionState,
  type CandidateDecisionActionErrorCode,
  type CandidateDecisionActionState,
} from "@/features/roles/candidate-decision-action-state";
import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsDecisionView,
  SourcingResultsReviewRowView,
  SourcingResultsReviewRunView,
} from "@/features/roles/sourcing-results-view-model";

import { CandidateRejectionDialog } from "../candidate-rejection-dialog";

export type CandidateDecisionControlsProps = Readonly<{
  row: SourcingResultsReviewRowView;
  roleId: string;
  runId: string;
  reasons: SourcingResultsReviewRunView["rejectionReasons"];
  /** PRO-344. Where this row sits in the list the Member is looking at,
   * stored beside the decision. */
  presentation: SourcingResultsDecisionPresentation;
  /** PRO-331 passes the thread so the superseded link lands on the chat. */
  threadId?: string | null;
  /** Called once with the stored decision after a confirmed save. The action
   * revalidates the Role's layout, so the page refreshes itself; an extra
   * `router.refresh()` here duplicated that round trip and could hold a later
   * lost response on "Saving". */
  onDecided?: ((decision: SourcingResultsDecisionView) => void) | undefined;
}>;

type DecisionErrorKey =
  | "errors.forbidden"
  | "errors.conflict"
  | "errors.invalid"
  | "errors.superseded"
  | "errors.unavailable";

/** Approve answers with these codes only; a Reject refusal is shown inside its
 * dialog. Anything else reads as an invalid submission. */
function decisionErrorKey(
  code: CandidateDecisionActionErrorCode,
): DecisionErrorKey {
  switch (code) {
    case "forbidden":
      return "errors.forbidden";
    case "conflict":
      return "errors.conflict";
    case "superseded":
      return "errors.superseded";
    case "unavailable":
      return "errors.unavailable";
    default:
      return "errors.invalid";
  }
}

async function safelyApprove(
  state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  try {
    return await approveCandidateFromResultsAction(state, formData);
  } catch (error) {
    unstable_rethrow(error);
    return { status: "error", code: "unavailable" };
  }
}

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
  threadId = null,
  onDecided,
}: CandidateDecisionControlsProps): ReactNode {
  const t = useTranslations("Product.Role.sourcing.results.decision");
  const tRejection = useTranslations("Product.rejection");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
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
  const [approveState, approveAction, isApproving] = useActionState<
    CandidateDecisionActionState,
    FormData
  >(async (previous, formData) => {
    formData.set("contextShownAt", readShownAt());
    const result = await safelyApprove(previous, formData);
    // A definitive refusal ends that request; an uncertain one is retried
    // under the same key so it can never be recorded twice.
    if (result.status === "error" && result.code !== "unavailable")
      setIdempotencyKey(crypto.randomUUID());
    return result;
  }, idleCandidateDecisionActionState);
  const contextFields = toCandidateDecisionPresentationFields(presentation);
  const [rejectedHere, setRejectedHere] =
    useState<SourcingResultsDecisionView | null>(null);
  const [isRejecting, setIsRejecting] = useState(false);
  const announced = useRef<CandidateDecisionActionState | null>(null);
  const decisionRegion = useRef<HTMLDivElement | null>(null);

  const approvedHere =
    approveState.status === "success" ? approveState.decision : null;
  const decidedHere = rejectedHere ?? approvedHere;
  const decided = decidedHere ?? row.decision;

  useEffect(() => {
    if (approveState.status !== "success" || announced.current === approveState)
      return;
    announced.current = approveState;
    onDecided?.(approveState.decision);
  }, [approveState, onDecided]);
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
  const uncertain =
    approveState.status === "error" && approveState.code === "unavailable";
  const settledElsewhere =
    approveState.status === "error" &&
    (approveState.code === "conflict" || approveState.code === "superseded");
  const existing =
    approveState.status === "error" ? approveState.existingDecision : undefined;

  return (
    <div className="space-y-2">
      {settledElsewhere ? null : (
        <div className="flex flex-wrap items-start gap-2">
          <form action={approveAction}>
            <input name="roleId" type="hidden" value={roleId} />
            <input name="runId" type="hidden" value={runId} />
            <input name="resultId" type="hidden" value={row.resultId} />
            <input name="candidacyId" type="hidden" value={row.candidacyId} />
            <input
              name="profileSnapshotId"
              type="hidden"
              value={row.profileSnapshotId}
            />
            <input
              name="strategyVersionId"
              type="hidden"
              value={row.strategyVersionId}
            />
            <input
              name="expectedLockVersion"
              type="hidden"
              value={row.candidacyLockVersion}
            />
            <input
              name="expectedReviewDisposition"
              type="hidden"
              value={row.reviewDisposition}
            />
            <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
            {Object.entries(contextFields).map(([name, value]) => (
              <input key={name} name={name} type="hidden" value={value} />
            ))}
            <Button
              disabled={isApproving || isRejecting}
              size="sm"
              type="submit"
            >
              {isApproving
                ? t("approving")
                : uncertain
                  ? t("retry")
                  : t("approve")}
            </Button>
          </form>
          <CandidateRejectionDialog
            common={{
              roleId,
              runId,
              resultId: row.resultId,
              candidacyId: row.candidacyId,
              profileSnapshotId: row.profileSnapshotId,
              strategyVersionId: row.strategyVersionId,
              expectedLockVersion: row.candidacyLockVersion,
              expectedReviewDisposition: row.reviewDisposition,
              ...contextFields,
            }}
            disabled={isApproving}
            onPending={setIsRejecting}
            readShownAt={readShownAt}
            onRecorded={(decision) => {
              setRejectedHere(decision);
              onDecided?.(decision);
            }}
            reasons={reasons}
            triggerSize="sm"
          />
        </div>
      )}
      {approveState.status === "error" ? (
        <Alert variant="destructive">
          <AlertTitle>{t("errors.title")}</AlertTitle>
          <AlertDescription>
            {existing === undefined
              ? t(decisionErrorKey(approveState.code))
              : existing.action === "approve"
                ? t("errors.existingApproved")
                : t("errors.existingRejected", {
                    reason:
                      existing.reason ?? tRejection("savedReasonUnavailable"),
                  })}
            {approveState.code === "superseded" ? (
              <span className="block">
                <Link
                  className="underline underline-offset-2"
                  href={newestRunHref}
                >
                  {t("errors.supersededLink")}
                </Link>
              </span>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
