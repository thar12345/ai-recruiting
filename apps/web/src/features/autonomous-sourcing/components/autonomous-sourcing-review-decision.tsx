"use client";

import { useId, useState } from "react";

import {
  autonomousSourcingApproveReasonCodes,
  autonomousSourcingRejectReasonCodes,
  autonomousSourcingReviewNoteMaxLength,
  validateAutonomousSourcingReviewReasons,
  type AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewReasonCode,
} from "@provena/domain";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { autonomousSourcingReviewFormFields as fields } from "@/features/autonomous-sourcing/autonomous-sourcing-review-contract";

/** What the decision form hands the screen to submit. */
export type AutonomousSourcingReviewSubmission = Readonly<{
  decision: AutonomousSourcingReviewDecision;
  formData: FormData;
  fullName: string;
}>;

/**
 * Approve and Reject for one person. Choosing one opens that side's quick picks
 * and a note. A rejection needs a pick or a note, and Other needs a note, so the
 * confirm button waits for them; the database still refuses a request that gets
 * past it. Each time the form opens it holds one idempotency key, so pressing
 * confirm again after a failure repeats the intent instead of making a new one.
 * The time the card has been in front of the Member is read when they confirm
 * and clamped to the bound the database holds.
 */
export function AutonomousSourcingReviewDecision({
  expectedDecisionId = null,
  fullName,
  getDwellMs,
  initialDecision = null,
  onCancel,
  onSubmit,
  pending,
  resultId,
  roleId,
}: Readonly<{
  /** The rejection this approval replaces; null for a person nobody decided. */
  expectedDecisionId?: string | null;
  fullName: string;
  /** How long the card has been showing, in milliseconds; null when it was not. */
  getDwellMs: () => number | null;
  /** Opens the form on this side straight away. */
  initialDecision?: AutonomousSourcingReviewDecision | null;
  /** Closes a form that opened straight away. */
  onCancel?: () => void;
  onSubmit: (submission: AutonomousSourcingReviewSubmission) => void;
  pending: boolean;
  resultId: string;
  roleId: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.review");
  const [decision, setDecision] =
    useState<AutonomousSourcingReviewDecision | null>(initialDecision);
  const [picks, setPicks] = useState<readonly string[]>([]);
  const [note, setNote] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const groupId = useId();
  const noteId = useId();
  const hintId = useId();

  function open(next: AutonomousSourcingReviewDecision) {
    setDecision(next);
    setPicks([]);
    setNote("");
    setIdempotencyKey(crypto.randomUUID());
  }

  function close() {
    setDecision(null);
    setPicks([]);
    setNote("");
    onCancel?.();
  }

  if (decision === null) {
    return (
      <div className="flex w-full flex-col gap-2 sm:flex-row">
        <Button
          className="min-h-11 w-full sm:w-auto"
          disabled={pending}
          onClick={() => open("approved")}
          type="button"
        >
          {t("decision.approve")}
        </Button>
        <Button
          className="min-h-11 w-full sm:w-auto"
          disabled={pending}
          onClick={() => open("rejected")}
          type="button"
          variant="outline"
        >
          {t("decision.reject")}
        </Button>
      </div>
    );
  }

  const side: AutonomousSourcingReviewDecision = decision;
  const approving = side === "approved";
  const titleKey = approving ? "decision.approveTitle" : "decision.rejectTitle";
  const picksKey = approving ? "decision.approvePicks" : "decision.rejectPicks";
  const noteKey = approving ? "decision.approveNote" : "decision.rejectNote";
  const confirmKey = approving
    ? "decision.confirmApprove"
    : "decision.confirmReject";
  const confirmVariant = approving ? "default" : "destructive";
  const codes: readonly AutonomousSourcingReviewReasonCode[] = approving
    ? autonomousSourcingApproveReasonCodes
    : autonomousSourcingRejectReasonCodes;
  const trimmedNote = note.trim() === "" ? null : note;
  const check = validateAutonomousSourcingReviewReasons({
    decision: side,
    note: trimmedNote,
    picks,
  });
  const hint =
    check === "reason_required"
      ? picks.length === 0
        ? t("decision.needReason")
        : t("decision.needNote")
      : check === "note_too_long"
        ? t("decision.tooLong")
        : null;

  function confirm() {
    if (check !== "ok") return;
    const dwell = getDwellMs();
    const formData = new FormData();
    formData.set(fields.roleId, roleId);
    formData.set(fields.resultId, resultId);
    if (approving) {
      formData.set(fields.expectedDecisionId, expectedDecisionId ?? "");
    }
    formData.set(fields.quickPicks, picks.join(","));
    formData.set(fields.note, note);
    formData.set(
      fields.dwellMs,
      dwell === null ? "" : String(Math.round(dwell)),
    );
    formData.set(fields.idempotencyKey, idempotencyKey);
    onSubmit({ decision: side, formData, fullName });
  }

  return (
    <form
      className="flex w-full min-w-0 flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        confirm();
      }}
    >
      <h4 className="type-section-title">{t(titleKey, { name: fullName })}</h4>
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="type-label" id={groupId}>
          {t(picksKey)}
        </legend>
        <ToggleGroup
          aria-labelledby={groupId}
          className="flex-wrap"
          disabled={pending}
          multiple
          onValueChange={(next) => setPicks(next.map(String))}
          value={[...picks]}
          variant="outline"
        >
          {codes.map((code) => (
            <ToggleGroupItem
              className="h-auto min-h-11 max-w-full whitespace-normal"
              key={code}
              value={code}
            >
              {t(`decision.picks.${code}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </fieldset>
      <div className="flex min-w-0 flex-col gap-1">
        <label className="type-label" htmlFor={noteId}>
          {t(noteKey)}
        </label>
        <Textarea
          aria-describedby={hint === null ? undefined : hintId}
          disabled={pending}
          id={noteId}
          maxLength={autonomousSourcingReviewNoteMaxLength}
          onChange={(event) => setNote(event.target.value)}
          value={note}
        />
        {hint === null ? null : (
          <p className="type-caption text-muted-foreground" id={hintId}>
            {hint}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          className="min-h-11 w-full sm:w-auto"
          disabled={pending || check !== "ok"}
          type="submit"
          variant={confirmVariant}
        >
          {pending ? t("decision.saving") : t(confirmKey)}
        </Button>
        <Button
          className="min-h-11 w-full sm:w-auto"
          disabled={pending}
          onClick={close}
          type="button"
          variant="ghost"
        >
          {t("decision.cancel")}
        </Button>
      </div>
    </form>
  );
}
