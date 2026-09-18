"use client";

import { useActionState, useId } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  CheckIcon,
  CircleAlertIcon,
  PlayIcon,
  Undo2Icon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";

import { setSourcingStrategyApprovalAction } from "@/features/roles/sourcing-actions";
import {
  idleSourcingApprovalActionState,
  type SourcingApprovalActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingApprovalBlockedReason,
  SourcingUndoBlockedReason,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree, following `sourcing-strategy.tsx`.
type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

/** F5's one combined disabled-reason vocabulary for Approve and Undo alike. */
type SourcingControlBlockedReason =
  "archived" | SourcingApprovalBlockedReason | SourcingUndoBlockedReason;

function blockedReasonText(
  t: Translate,
  reason: SourcingControlBlockedReason,
): string {
  switch (reason) {
    case "archived":
      return t("approval.blocked.archived");
    case "brain_not_approved":
      return t("approval.blocked.brainNotApproved");
    case "empty_strategy":
      return t("approval.blocked.emptyStrategy");
    case "run_active":
      return t("approval.blocked.runActive");
  }
}

const approvalErrorKeys = {
  conflict: "conflict",
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "role-brain-not-approved": "roleBrainNotApproved",
  "role-locked": "roleLocked",
  "run-active": "runActive",
  "strategy-empty": "strategyEmpty",
  unavailable: "unavailable",
} as const;

/**
 * The outcome of approving or withdrawing, in its own component with two
 * literal returns -- following `ClientReviewFeedback` -- so neither branch's
 * fixed `aria-live`/`role` sits inside a conditional expression a reviewer
 * (or the copy-policy lint rule, which treats any nested conditional in a
 * JSX subtree as a place user copy could hide) would have to read twice.
 */
function ApprovalFeedback({
  id,
  state,
  t,
}: Readonly<{
  id: string;
  state: SourcingApprovalActionState;
  t: Translate;
}>) {
  if (state.status === "idle") return null;
  if (state.status === "success") {
    return (
      <div className="px-4 pb-4">
        <Alert aria-live="polite" id={id} role="status" variant="success">
          <CheckCircle2Icon aria-hidden="true" />
          <AlertDescription>
            {state.approved
              ? t("approval.feedback.approved")
              : t("approval.feedback.withdrawn")}
          </AlertDescription>
        </Alert>
      </div>
    );
  }
  return (
    <div className="px-4 pb-4">
      <Alert aria-live="assertive" id={id} role="alert" variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("approval.feedback.refusedTitle")}</AlertTitle>
        <AlertDescription>
          {t(`approval.feedback.${approvalErrorKeys[state.code]}`)}
        </AlertDescription>
      </Alert>
    </div>
  );
}

/**
 * Approve the current strategy version, or undo an existing approval -- one
 * form, one button whose label and hidden `approved` field invert depending
 * on `view.approval`. Run stays disabled in F5 by owner decision: F6 gates it
 * on approval, so its own reason switches with the same state rather than
 * this card pretending a run is one click away.
 */
export function SourcingControls({
  archived,
  view,
}: Readonly<{ archived: boolean; view: SourcingWorkspaceView }>) {
  const t = useTranslations("Product.Role.sourcing");
  const format = useFormatter();
  const feedbackId = useId();
  const approveReasonId = useId();
  const undoReasonId = useId();
  const runReasonId = useId();
  const [state, formAction, isPending] = useActionState(
    setSourcingStrategyApprovalAction,
    idleSourcingApprovalActionState,
  );

  const approval = view.approval;
  const isApproved = approval.kind === "approved";

  // Approving is blocked by the Role Brain or an empty spec; undoing is
  // blocked only while a search runs, per `set_sourcing_strategy_approval`'s
  // own guard order -- neither is gated on the other's operand.
  const actionBlockedReason: SourcingControlBlockedReason | null = archived
    ? "archived"
    : isApproved
      ? view.undoBlockedReason
      : view.approveBlockedReason;
  const disabled =
    isPending || view.currentVersionId === null || actionBlockedReason !== null;
  const reasonId = isApproved ? undoReasonId : approveReasonId;

  const statusLine = (() => {
    if (approval.kind === "approved") {
      return approval.byName === null
        ? t("approval.status.approvedUnattributed", {
            date: format.dateTime(new Date(approval.at), "shortDateTime"),
          })
        : t("approval.status.approved", {
            date: format.dateTime(new Date(approval.at), "shortDateTime"),
            reviewer: approval.byName,
          });
    }
    if (approval.kind === "stale") {
      return t("approval.status.stale", {
        version: approval.approvedVersionNumber,
      });
    }
    // `unavailable` (no strategy yet) and `not_approved` both offer the same
    // Approve control, disabled for the same reasons an edit is: the Brain,
    // or a spec with nothing to approve.
    const blocked = archived ? "archived" : view.approveBlockedReason;
    return blocked === null
      ? t("approval.status.notApproved")
      : blockedReasonText(t, blocked);
  })();

  // A second, separate note beneath the button: the status line above already
  // states the current approve-side reason when nothing is approved yet, so
  // this only fires when the status line is about something else (an
  // attestation or a stale one) and the button is disabled for its own reason.
  const secondaryReasonText =
    (approval.kind === "approved" || approval.kind === "stale") &&
    actionBlockedReason !== null
      ? blockedReasonText(t, actionBlockedReason)
      : null;

  return (
    <Card className="gap-0 py-0">
      <form
        action={formAction}
        aria-busy={isPending}
        aria-describedby={feedbackId}
      >
        <input name="roleId" type="hidden" value={view.roleId} />
        <input
          name="versionId"
          type="hidden"
          value={view.currentVersionId ?? ""}
        />
        <input
          name="lockVersion"
          type="hidden"
          value={view.lockVersion ?? ""}
        />
        <input
          name="approved"
          type="hidden"
          value={isApproved ? "false" : "true"}
        />

        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h2 className="type-card-title">{t("approval.title")}</h2>
            <p className="type-caption text-muted-foreground">{statusLine}</p>
          </div>
          <Button
            {...(secondaryReasonText === null
              ? {}
              : { "aria-describedby": reasonId })}
            disabled={disabled}
            type="submit"
          >
            {isApproved ? (
              <Undo2Icon aria-hidden="true" data-icon="inline-start" />
            ) : (
              <CheckIcon aria-hidden="true" data-icon="inline-start" />
            )}
            {isApproved ? t("approval.undo") : t("approval.approve")}
          </Button>
        </div>
      </form>

      {secondaryReasonText === null ? null : (
        <p
          className="px-4 pb-3 type-caption text-muted-foreground"
          id={reasonId}
        >
          {secondaryReasonText}
        </p>
      )}

      <ApprovalFeedback id={feedbackId} state={state} t={t} />

      <Separator />

      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 className="type-card-title">{t("run.title")}</h2>
          <p className="type-caption text-muted-foreground" id={runReasonId}>
            {isApproved ? t("run.notAvailable") : t("run.notApproved")}
          </p>
        </div>
        <Button aria-describedby={runReasonId} disabled type="button">
          <PlayIcon aria-hidden="true" data-icon="inline-start" />
          {t("run.run")}
        </Button>
      </div>
    </Card>
  );
}
