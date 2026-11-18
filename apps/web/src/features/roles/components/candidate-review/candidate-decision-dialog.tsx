"use client";

import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useTranslations } from "next-intl";
import {
  candidateReviewApprovalMaximumCodes,
  candidateReviewApprovalReasonCodes,
  candidateReviewApprovalNoteRequiredCodes,
  candidateReviewReasonCatalogVersion,
  candidateReviewReasonTextMaxLength,
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReason,
  type CandidateReviewApprovalReasonCode,
  type CandidateReviewStandardReasonCode,
} from "@provena/domain";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { CandidateDecisionPresentationFields } from "@/features/roles/candidate-decision-context";
import type {
  SourcingResultsDecisionView,
  SourcingResultsReviewRunView,
} from "@/features/roles/sourcing-results-view-model";
import type { CandidateDecisionActor } from "./candidate-decision-saves";

type Common = Readonly<{
  roleId: string;
  runId: string;
  resultId: string;
  candidacyId: string;
  profileSnapshotId: string;
  strategyVersionId: string;
  expectedLockVersion: string;
  /** PRO-347. The Member's verdict corrections as the JSON array the Server
   * Actions accept, `"[]"` when there are none. */
  criterionCorrections: string;
}> &
  CandidateDecisionPresentationFields &
  (
    | Readonly<{ expectedReviewDisposition: "pending" | "skipped" }>
    /** PRO-527. A change to a stored decision is fenced to that decision. */
    | Readonly<{ expectedReviewActionId: string }>
  );

type DecisionDialogProps = Readonly<{
  /** Who an optimistic decision is shown as made by. */
  actor: CandidateDecisionActor;
  common: Common;
  /** Called once when the Member confirms, with the request exactly as the
   * action will receive it and the decision to show until it answers. */
  onConfirm: (
    request: FormData,
    optimistic: SourcingResultsDecisionView,
  ) => void;
  /** The `contextShownAt` form value, read when the reason is submitted. */
  readShownAt: () => string;
  triggerSize?: "sm" | "default";
  /** Replaces the trigger's name where the approval also moves on to the next
   * candidate. The dialog's own buttons keep theirs. */
  triggerLabel?: string | undefined;
  /** A keyboard hint shown after the trigger's label. */
  triggerHint?: ReactNode;
  /** The trigger button, for a keyboard shortcut that presses it. */
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  /** The request the server refused, whose words the dialog offers again: the
   * note, and for an approval the tags that are still in the catalogue. */
  seed?: FormData | undefined;
  /** PRO-527. The dialog changes a stored decision to this variant, so it says
   * so and its trigger is a quiet button, not the way to decide. */
  switching?: boolean | undefined;
}>;

export type CandidateDecisionDialogProps = DecisionDialogProps &
  (
    | Readonly<{ variant: "approve" }>
    | Readonly<{
        variant: "reject";
        reasons: SourcingResultsReviewRunView["rejectionReasons"];
      }>
  );

/**
 * The reason dialog for one results row.
 *
 * Reject offers a review standard, a current Role Brain anti-pattern or custom
 * text, and a pick confirms at once. Approve asks for one to three tags and a
 * note, which "Other" makes mandatory; it never preselects a tag and confirms
 * with the Approve button or Enter. Either way a confirmation closes the dialog
 * and hands the request to the caller, which shows the decision at once and
 * saves it (PRO-430); the dialog never waits for the server and never
 * navigates. Each confirmation carries a new idempotency key.
 *
 * The dialog also measures what the Member did, for later label-quality
 * checks: how long it was open, and which reason they picked first even if they
 * changed their mind. Both travel in the decision context.
 */
export function CandidateDecisionDialog(props: CandidateDecisionDialogProps) {
  const {
    actor,
    common,
    onConfirm,
    readShownAt,
    triggerHint,
    triggerLabel,
    triggerRef,
    seed,
    switching = false,
  } = props;
  const triggerSize = props.triggerSize ?? "default";
  const approving = props.variant === "approve";
  const tReject = useTranslations("Product.rejection");
  const tDecision = useTranslations("Product.Role.sourcing.results.decision");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<readonly string[]>([]);
  // A refused decision closed its dialog before the server answered, so its
  // words come back here once, when the refusal arrives. Later edits are the
  // Member's own.
  const [seededFrom, setSeededFrom] = useState<FormData | null>(null);
  if (seed !== undefined && seed !== seededFrom) {
    const words = seed.get("reasonText");
    const tags = seed.get("reasonCodes");
    setSeededFrom(seed);
    setNote(typeof words === "string" ? words : "");
    setPicked(
      approving && typeof tags === "string"
        ? tags
            .split(",")
            .filter((code) =>
              (
                candidateReviewApprovalReasonCodes as readonly string[]
              ).includes(code),
            )
            .slice(0, candidateReviewApprovalMaximumCodes)
        : [],
    );
  }
  // The words are too long, or empty, for the command to accept.
  const [reasonError, setReasonError] = useState(false);
  // The browser's clock when the dialog opened; read when a decision is
  // submitted, never during render.
  const openedAt = useRef<number | null>(null);
  // The first reason picked this time the dialog was open, even if unpicked.
  const firstPicked = useRef<string>("");
  const firstTag = useRef<HTMLButtonElement | null>(null);
  const tagsHintId = useId();
  const customReasonValid = validateCandidateReviewRejectionReason({
    kind: "custom",
    text: note,
  }).ok;
  const approvalValid = validateCandidateReviewApprovalReason({
    codes: picked,
    catalogVersion: candidateReviewReasonCatalogVersion,
    note,
  }).ok;
  const noteRequired = picked.some((code) =>
    (candidateReviewApprovalNoteRequiredCodes as readonly string[]).includes(
      code,
    ),
  );
  const maximumPicked = picked.length >= candidateReviewApprovalMaximumCodes;

  const commonForm = () => {
    const data = new FormData();
    for (const [key, value] of Object.entries(common)) data.set(key, value);
    data.set("idempotencyKey", crypto.randomUUID());
    data.set("contextShownAt", readShownAt());
    data.set(
      "contextDialogOpenedAt",
      openedAt.current === null ? "" : String(openedAt.current),
    );
    data.set("contextFirstReasonCode", "");
    data.set("reasonText", note);
    return data;
  };
  const confirm = (
    data: FormData,
    reasonText: string | null,
    reasonNote: string | null,
  ) => {
    setReasonError(false);
    setNote("");
    setPicked([]);
    setOpen(false);
    onConfirm(data, {
      action: approving ? "approve" : "reject",
      actorDisplayName: actor.displayName,
      actorMemberId: actor.memberId,
      note: reasonNote,
      occurredAt: new Date().toISOString(),
      reasonText,
    });
  };
  const submitStandard = (code: CandidateReviewStandardReasonCode) => {
    if (props.variant !== "reject") return;
    const reason = validateCandidateReviewRejectionReason({
      kind: "standard",
      code,
      catalogVersion: props.reasons.standardCatalogVersion,
      note,
    });
    if (!reason.ok || reason.value.kind !== "standard") {
      setReasonError(true);
      return;
    }
    const data = commonForm();
    data.set("reasonKind", "standard");
    data.set("reasonCode", code);
    data.set("contextFirstReasonCode", code);
    data.set(
      "reasonCatalogVersion",
      String(props.reasons.standardCatalogVersion),
    );
    confirm(data, tReject(`standards.${code}`), reason.value.note);
  };
  const submitBrain = (itemId: string) => {
    if (props.variant !== "reject" || props.reasons.brainVersionId === null)
      return;
    const reason = validateCandidateReviewRejectionReason({
      kind: "brain",
      itemId,
      versionId: props.reasons.brainVersionId,
      note,
    });
    if (!reason.ok || reason.value.kind !== "brain") {
      setReasonError(true);
      return;
    }
    const data = commonForm();
    data.set("reasonKind", "brain");
    data.set("reasonItemId", itemId);
    data.set("reasonVersionId", props.reasons.brainVersionId);
    confirm(
      data,
      props.reasons.brain.find((reason) => reason.itemId === itemId)?.text ??
        null,
      reason.value.note,
    );
  };
  const submitCustom = () => {
    const reason = validateCandidateReviewRejectionReason({
      kind: "custom",
      text: note,
    });
    if (!reason.ok || reason.value.kind !== "custom") {
      setReasonError(true);
      return;
    }
    const data = commonForm();
    data.set("reasonKind", "custom");
    confirm(data, reason.value.text, null);
  };
  const submitApproval = () => {
    const reason = validateCandidateReviewApprovalReason({
      codes: picked,
      catalogVersion: candidateReviewReasonCatalogVersion,
      note,
    });
    if (!reason.ok) return;
    const data = commonForm();
    data.set("reasonCodes", picked.join(","));
    data.set(
      "reasonCatalogVersion",
      String(candidateReviewReasonCatalogVersion),
    );
    data.set(
      "contextFirstReasonCode",
      firstPicked.current || (picked[0] ?? ""),
    );
    confirm(
      data,
      reason.value.codes
        .map((code) => tDecision(`approveDialog.tags.${code}`))
        .join(", "),
      reason.value.note,
    );
  };
  const pickTags = (next: readonly string[]) => {
    if (firstPicked.current === "") {
      const [first] = next;
      if (first !== undefined) firstPicked.current = first;
    }
    setPicked(next.slice(0, candidateReviewApprovalMaximumCodes));
  };
  // Space selects a tag as on any toggle button. Enter would select it too,
  // so it confirms instead: the Member should not have to leave the tags to
  // approve. A textarea keeps Enter for a new line.
  const confirmWithEnter = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submitApproval();
  };

  const copy = approving
    ? {
        title: switching
          ? tDecision("switch.approveDialog.title")
          : tDecision("approveDialog.title"),
        description: switching
          ? tDecision("switch.approveDialog.description")
          : tDecision("approveDialog.description"),
        cancel: tDecision("approveDialog.cancel"),
      }
    : {
        title: switching
          ? tDecision("switch.rejectDialog.title")
          : tReject("title"),
        description: switching
          ? tDecision("switch.rejectDialog.description")
          : tReject("description"),
        cancel: tReject("cancel"),
      };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          openedAt.current = Date.now();
          firstPicked.current = "";
        } else if (approving) {
          // No tag is preselected the next time the dialog opens.
          setPicked([]);
          setNote("");
        }
        setReasonError(false);
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={
          <Button
            variant={approving && !switching ? "default" : "outline"}
            size={triggerSize}
            ref={triggerRef}
          />
        }
      >
        {triggerLabel ??
          (approving ? tDecision("approve") : tReject("trigger"))}
        {triggerHint}
      </DialogTrigger>
      <DialogContent
        closeLabel={copy.cancel}
        initialFocus={approving ? firstTag : undefined}
      >
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        {props.variant === "approve" ? (
          <FieldGroup>
            <FieldSet aria-describedby={tagsHintId}>
              <FieldLegend variant="label">
                {tDecision("approveDialog.tagsTitle")}
              </FieldLegend>
              <FieldDescription id={tagsHintId}>
                {tDecision("approveDialog.tagsDescription", {
                  maximum: candidateReviewApprovalMaximumCodes,
                })}
              </FieldDescription>
              <ToggleGroup
                className="flex-wrap"
                multiple
                onKeyDown={confirmWithEnter}
                onValueChange={pickTags}
                size="sm"
                value={picked}
                variant="outline"
              >
                {candidateReviewApprovalReasonCodes.map(
                  (code: CandidateReviewApprovalReasonCode, index) => (
                    <ToggleGroupItem
                      className="h-auto min-h-7 max-w-full whitespace-normal"
                      disabled={maximumPicked && !picked.includes(code)}
                      key={code}
                      ref={index === 0 ? firstTag : undefined}
                      value={code}
                    >
                      {tDecision(`approveDialog.tags.${code}`)}
                    </ToggleGroupItem>
                  ),
                )}
              </ToggleGroup>
              {maximumPicked ? (
                <FieldDescription>
                  {tDecision("approveDialog.maximumReached", {
                    maximum: candidateReviewApprovalMaximumCodes,
                  })}
                </FieldDescription>
              ) : null}
            </FieldSet>
            <Field data-invalid={reasonError}>
              <FieldLabel htmlFor="candidate-approval-note">
                {tDecision("approveDialog.noteLabel")}
              </FieldLabel>
              <Textarea
                aria-invalid={reasonError}
                id="candidate-approval-note"
                onChange={(event) => setNote(event.target.value)}
                placeholder={tDecision("approveDialog.notePlaceholder")}
                required={noteRequired}
                value={note}
              />
              <FieldDescription>
                {noteRequired
                  ? tDecision("approveDialog.noteRequiredForOther")
                  : tDecision("approveDialog.noteOptional")}
              </FieldDescription>
              <FieldDescription>
                {tDecision("approveDialog.characterCount", {
                  count: Array.from(note).length,
                  maximum: candidateReviewReasonTextMaxLength,
                })}
              </FieldDescription>
            </Field>
          </FieldGroup>
        ) : (
          <FieldGroup>
            <FieldSet>
              <FieldLegend variant="label">
                {tReject("standardsTitle")}
              </FieldLegend>
              <div className="flex flex-col gap-2">
                {props.reasons.standards.map((code) => (
                  <Button
                    key={code}
                    type="button"
                    variant="outline"
                    className="h-auto w-full justify-start text-left whitespace-normal"
                    onClick={() => submitStandard(code)}
                  >
                    {tReject(`standards.${code}`)}
                  </Button>
                ))}
              </div>
            </FieldSet>
            {props.reasons.brain.length > 0 ? (
              <FieldSet>
                <FieldLegend variant="label">
                  {tReject("brainTitle")}
                </FieldLegend>
                <FieldDescription>
                  {tReject("brainDescription")}
                </FieldDescription>
                <div className="flex flex-col gap-2">
                  {props.reasons.brain.map((reason) => (
                    <Button
                      key={reason.itemId}
                      type="button"
                      variant="outline"
                      className="h-auto w-full justify-start text-left whitespace-normal"
                      onClick={() => submitBrain(reason.itemId)}
                    >
                      {reason.text}
                    </Button>
                  ))}
                </div>
              </FieldSet>
            ) : null}
            <Field data-invalid={reasonError}>
              <FieldLabel htmlFor="candidate-rejection-note">
                {tReject("customLabel")}
              </FieldLabel>
              <Textarea
                id="candidate-rejection-note"
                value={note}
                aria-invalid={reasonError}
                onChange={(event) => setNote(event.target.value)}
                placeholder={tReject("customPlaceholder")}
              />
              <FieldDescription>
                {tReject("customDescription")}
              </FieldDescription>
              <FieldDescription>
                {tReject("characterCount", {
                  count: Array.from(note).length,
                  maximum: candidateReviewReasonTextMaxLength,
                })}
              </FieldDescription>
            </Field>
          </FieldGroup>
        )}
        {reasonError ? (
          <Alert variant="destructive">
            <AlertTitle>
              {approving ? tDecision("errors.title") : tReject("errors.title")}
            </AlertTitle>
            <AlertDescription>
              {approving
                ? tDecision("approveDialog.errors.reason")
                : tReject("errors.reason")}
            </AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setOpen(false);
              setReasonError(false);
              if (approving) {
                setPicked([]);
                setNote("");
              }
            }}
          >
            {copy.cancel}
          </Button>
          {approving ? (
            <Button
              type="button"
              disabled={!approvalValid}
              onClick={submitApproval}
            >
              {tDecision("approveDialog.save")}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={!customReasonValid}
              onClick={submitCustom}
            >
              {tReject("save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
