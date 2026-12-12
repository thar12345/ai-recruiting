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
  candidateReviewRejectionReasonSeparator,
  candidateReviewStandardReasonCodes,
  validateCandidateReviewApprovalReason,
  validateCandidateReviewRejectionReasons,
  type CandidateReviewApprovalReasonCode,
  type CandidateReviewRejectionPickInput,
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
import {
  parseRejectionReasons,
  rejectionReasonsField,
  serializeRejectionReasons,
} from "@/features/roles/candidate-rejection-reasons";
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

const standardPrefix = "standard:";
const brainPrefix = "brain:";

/**
 * The reason dialog for one results row.
 *
 * Reject offers review standards and current Role Brain anti-patterns as toggle
 * buttons, any number in any mix, kept in the order they were picked, and an
 * optional note. With nothing picked the note is a custom reason. It never
 * preselects a reason and confirms with the Save button or Enter, as Approve
 * does. Approve asks for one to three tags and a note, which "Other" makes
 * mandatory. Either way a confirmation closes the dialog
 * and hands the request to the caller, which shows the decision at once and
 * saves it (PRO-430); the dialog never waits for the server and never
 * navigates. Each confirmation carries a new idempotency key.
 *
 * The dialog also measures what the Member did, for later label-quality
 * checks: how long it was open, and which review standard they picked first
 * even if they changed their mind. Both travel in the decision context.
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
    const rejected = seed.get(rejectionReasonsField);
    setSeededFrom(seed);
    setNote(typeof words === "string" ? words : "");
    setPicked(
      approving
        ? typeof tags === "string"
          ? tags
              .split(",")
              .filter((code) =>
                (
                  candidateReviewApprovalReasonCodes as readonly string[]
                ).includes(code),
              )
              .slice(0, candidateReviewApprovalMaximumCodes)
          : []
        : props.variant === "reject" && typeof rejected === "string"
          ? stillOffered(parseRejectionReasons(rejected) ?? [], props.reasons)
          : [],
    );
  }
  // The words are too long, or empty, for the command to accept.
  const [reasonError, setReasonError] = useState(false);
  // The browser's clock when the dialog opened; read when a decision is
  // submitted, never during render.
  const openedAt = useRef<number | null>(null);
  // The first reason picked this time the dialog was open, even if unpicked:
  // an approval tag, or for a rejection the code of the review standard, empty
  // when the first pick was a Role Brain item.
  const firstPicked = useRef<string>("");
  const firstPickedSet = useRef(false);
  const firstTag = useRef<HTMLButtonElement | null>(null);
  const tagsHintId = useId();
  const pickHintId = useId();
  const saveHintId = useId();
  const rejectionPicks =
    props.variant === "reject"
      ? picksOf(picked, props.reasons.brainVersionId)
      : [];
  const rejectionValid =
    props.variant === "reject" &&
    validateCandidateReviewRejectionReasons({
      reasons: rejectionPicks,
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
    firstPickedSet.current = false;
    onConfirm(data, {
      action: approving ? "approve" : "reject",
      actorDisplayName: actor.displayName,
      actorMemberId: actor.memberId,
      note: reasonNote,
      occurredAt: new Date().toISOString(),
      reasonText,
    });
  };
  const submitRejection = () => {
    if (props.variant !== "reject") return;
    const reason = validateCandidateReviewRejectionReasons({
      reasons: rejectionPicks,
      text: note,
    });
    if (!reason.ok) {
      setReasonError(true);
      return;
    }
    const data = commonForm();
    data.set(rejectionReasonsField, serializeRejectionReasons(rejectionPicks));
    // Reasons restored after a refusal were not picked this time the dialog
    // was open, so their first one stands in.
    const [restored] = rejectionPicks;
    data.set(
      "contextFirstReasonCode",
      firstPickedSet.current
        ? firstPicked.current
        : restored?.kind === "standard"
          ? restored.code
          : "",
    );
    if (reason.value.kind === "custom") {
      confirm(data, reason.value.text, null);
      return;
    }
    const labels = reason.value.reasons.map((pick) =>
      pick.kind === "standard"
        ? tReject(`standards.${pick.code}`)
        : (props.reasons.brain.find((item) => item.itemId === pick.itemId)
            ?.text ?? ""),
    );
    confirm(
      data,
      labels.join(candidateReviewRejectionReasonSeparator),
      reason.value.note,
    );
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
  // A toggle group reports its own picks. They join the other group's in the
  // order the Member made them: kept picks stay where they were, new ones go
  // last.
  const pickRejectionReasons = (prefix: string, next: readonly string[]) => {
    const group = next.map((value) => `${prefix}${value}`);
    if (!firstPickedSet.current && picked.length === 0) {
      const [first] = group;
      if (first !== undefined) {
        firstPicked.current = first.startsWith(standardPrefix)
          ? first.slice(standardPrefix.length)
          : "";
        firstPickedSet.current = true;
      }
    }
    setPicked([
      ...picked.filter((key) => !key.startsWith(prefix) || group.includes(key)),
      ...group.filter((key) => !picked.includes(key)),
    ]);
  };
  // Space selects a reason as on any toggle button. Enter would select it too,
  // so it confirms instead: the Member should not have to leave the reasons to
  // decide. A textarea keeps Enter for a new line.
  const confirmWithEnter = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (approving) submitApproval();
    else if (rejectionValid) submitRejection();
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
          firstPickedSet.current = false;
        } else {
          // No reason is preselected the next time the dialog opens.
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
      <DialogContent closeLabel={copy.cancel} initialFocus={firstTag}>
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
            <FieldSet aria-describedby={pickHintId}>
              <FieldLegend variant="label">
                {tReject("standardsTitle")}
              </FieldLegend>
              <FieldDescription id={pickHintId}>
                {tReject("pickDescription")}
              </FieldDescription>
              <ToggleGroup
                className="flex-wrap"
                multiple
                onKeyDown={confirmWithEnter}
                onValueChange={(next) =>
                  pickRejectionReasons(standardPrefix, next)
                }
                size="sm"
                value={picked
                  .filter((key) => key.startsWith(standardPrefix))
                  .map((key) => key.slice(standardPrefix.length))}
                variant="outline"
              >
                {props.reasons.standards.map((code, index) => (
                  <ToggleGroupItem
                    className="h-auto min-h-7 max-w-full whitespace-normal"
                    key={code}
                    ref={index === 0 ? firstTag : undefined}
                    value={code}
                  >
                    {tReject(`standards.${code}`)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </FieldSet>
            {props.reasons.brain.length > 0 ? (
              <FieldSet>
                <FieldLegend variant="label">
                  {tReject("brainTitle")}
                </FieldLegend>
                <FieldDescription>
                  {tReject("brainDescription")}
                </FieldDescription>
                <ToggleGroup
                  className="flex-wrap"
                  multiple
                  onKeyDown={confirmWithEnter}
                  onValueChange={(next) =>
                    pickRejectionReasons(brainPrefix, next)
                  }
                  size="sm"
                  value={picked
                    .filter((key) => key.startsWith(brainPrefix))
                    .map((key) => key.slice(brainPrefix.length))}
                  variant="outline"
                >
                  {props.reasons.brain.map((reason) => (
                    <ToggleGroupItem
                      className="h-auto min-h-7 max-w-full text-left whitespace-normal"
                      key={reason.itemId}
                      value={reason.itemId}
                    >
                      {reason.text}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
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
              {rejectionValid ? null : (
                <FieldDescription id={saveHintId}>
                  {tReject("saveHint")}
                </FieldDescription>
              )}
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
              setPicked([]);
              setNote("");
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
              aria-describedby={rejectionValid ? undefined : saveHintId}
              disabled={!rejectionValid}
              onClick={submitRejection}
            >
              {tReject("save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The picks as the domain validator takes them, from the dialog's pick keys.
 * A Role Brain pick is pinned to the version the dialog offered. */
function picksOf(
  picked: readonly string[],
  brainVersionId: string | null,
): readonly CandidateReviewRejectionPickInput[] {
  return picked.flatMap((key): CandidateReviewRejectionPickInput[] => {
    if (key.startsWith(standardPrefix))
      return [
        {
          kind: "standard",
          code: key.slice(standardPrefix.length),
          catalogVersion: 1,
        },
      ];
    return brainVersionId === null
      ? []
      : [
          {
            kind: "brain",
            itemId: key.slice(brainPrefix.length),
            versionId: brainVersionId,
          },
        ];
  });
}

/** The pick keys of a refused request that the dialog still offers: standards
 * it lists, and Role Brain items it lists under the version it offers now. */
function stillOffered(
  picks: readonly CandidateReviewRejectionPickInput[],
  reasons: SourcingResultsReviewRunView["rejectionReasons"],
): readonly string[] {
  const offered = new Set<string>(candidateReviewStandardReasonCodes);
  return picks.flatMap((pick) => {
    if (pick.kind === "standard")
      return offered.has(pick.code) &&
        (reasons.standards as readonly string[]).includes(pick.code) &&
        pick.catalogVersion === reasons.standardCatalogVersion
        ? [`${standardPrefix}${pick.code}`]
        : [];
    return reasons.brainVersionId === pick.versionId &&
      reasons.brain.some((item) => item.itemId === pick.itemId)
      ? [`${brainPrefix}${pick.itemId}`]
      : [];
  });
}
