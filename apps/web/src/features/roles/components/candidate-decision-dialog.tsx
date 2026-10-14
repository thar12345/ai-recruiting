"use client";

import {
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { Route } from "next";
import { unstable_rethrow } from "next/navigation";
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
import {
  approveCandidateFromResultsAction,
  rejectCandidateFromResultsAction,
} from "@/features/roles/candidate-decision-actions";
import {
  idleCandidateDecisionActionState,
  type CandidateDecisionActionState,
} from "@/features/roles/candidate-decision-action-state";
import type { CandidateDecisionPresentationFields } from "@/features/roles/candidate-decision-context";
import type {
  SourcingResultsDecisionView,
  SourcingResultsReviewRunView,
} from "@/features/roles/sourcing-results-view-model";
import { useSourcingPollHold } from "./sourcing/sourcing-status-poller";

async function safelyDecide(
  decide: typeof approveCandidateFromResultsAction,
  state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  try {
    return await decide(state, formData);
  } catch (error) {
    unstable_rethrow(error);
    return { status: "error", code: "unavailable" };
  }
}

const safelyApproveCandidate = (
  state: CandidateDecisionActionState,
  formData: FormData,
) => safelyDecide(approveCandidateFromResultsAction, state, formData);
const safelyRejectCandidate = (
  state: CandidateDecisionActionState,
  formData: FormData,
) => safelyDecide(rejectCandidateFromResultsAction, state, formData);

type Common = Readonly<{
  roleId: string;
  runId: string;
  resultId: string;
  candidacyId: string;
  profileSnapshotId: string;
  strategyVersionId: string;
  expectedLockVersion: string;
  expectedReviewDisposition: "pending" | "skipped";
  /** PRO-347. The Member's verdict corrections as the JSON array the Server
   * Actions accept, `"[]"` when there are none. */
  criterionCorrections: string;
}> &
  CandidateDecisionPresentationFields;

type DecisionDialogProps = Readonly<{
  common: Common;
  disabled: boolean;
  onPending: (pending: boolean) => void;
  /** The `contextShownAt` form value, read when the reason is submitted. */
  readShownAt: () => string;
  onRecorded: (decision: SourcingResultsDecisionView) => void;
  triggerSize?: "sm" | "default";
  /** Replaces the trigger's name where the approval also moves on to the next
   * candidate. The dialog's own buttons keep theirs. */
  triggerLabel?: string | undefined;
  /** A keyboard hint shown after the trigger's label. */
  triggerHint?: ReactNode;
  /** The trigger button, for a keyboard shortcut that presses it. */
  triggerRef?: Ref<HTMLButtonElement> | undefined;
}>;

export type CandidateDecisionDialogProps = DecisionDialogProps &
  (
    | Readonly<{
        variant: "approve";
        /** Where a superseded run's newer results are. */
        newestRunHref: Route;
      }>
    | Readonly<{
        variant: "reject";
        reasons: SourcingResultsReviewRunView["rejectionReasons"];
      }>
  );

/**
 * The reason dialog for one results row.
 *
 * Reject offers a review standard, a current Role Brain anti-pattern or custom
 * text, and a pick saves at once. Approve asks for one to three tags and a
 * note, which "Other" makes mandatory; it never preselects a tag and saves with
 * the Approve button or Enter. Either way a confirmed save closes the dialog
 * and reports the stored decision; it never navigates.
 *
 * The dialog also measures what the Member did, for later label-quality
 * checks: how long it was open, and which reason they picked first even if they
 * changed their mind. Both travel in the decision context.
 */
export function CandidateDecisionDialog(props: CandidateDecisionDialogProps) {
  const {
    common,
    disabled,
    onPending,
    readShownAt,
    onRecorded,
    triggerHint,
    triggerLabel,
    triggerRef,
  } = props;
  const triggerSize = props.triggerSize ?? "default";
  const approving = props.variant === "approve";
  const tReject = useTranslations("Product.rejection");
  const tDecision = useTranslations("Product.Role.sourcing.results.decision");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<readonly string[]>([]);
  // The words of the reason the Member chose. The command snapshots a Role
  // Brain reason from the item itself, so the receipt cannot supply them.
  const chosenReason = useRef<string | null>(null);
  const decide = approving ? safelyApproveCandidate : safelyRejectCandidate;
  const [state, action, actionPending] = useActionState<
    CandidateDecisionActionState,
    FormData
  >(async (previous, formData) => {
    const result = await decide(previous, formData);
    // Reported from here and not from an effect: the page the action refreshes
    // can replace this row's controls, and this dialog with them, before an
    // effect would run, and the row would never learn where focus belongs.
    if (result.status === "success") {
      onRecorded({
        ...result.decision,
        reasonText: result.decision.reasonText ?? chosenReason.current,
      });
      setNote("");
      setPicked([]);
      setOpen(false);
    }
    return result;
  }, idleCandidateDecisionActionState);
  const [transitionPending, startTransition] = useTransition();
  const pending = actionPending || transitionPending;
  useSourcingPollHold(pending);
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const frozenRequest = useRef<FormData | null>(null);
  // The browser's clock when the dialog opened; read when a decision is
  // submitted, never during render.
  const openedAt = useRef<number | null>(null);
  // The first reason picked this time the dialog was open, even if unpicked.
  const firstPicked = useRef<string>("");
  const firstTag = useRef<HTMLButtonElement | null>(null);
  const tagsHintId = useId();
  const uncertain = state.status === "error" && state.code === "unavailable";
  const locked = pending || uncertain || state.status === "success";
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
  const reasonError = state.status === "error" && state.code === "reason";
  // Another reviewer or a newer run already settled this candidate, so the
  // same approval cannot succeed on a retry; the message says what was stored.
  const settledElsewhere =
    approving &&
    state.status === "error" &&
    (state.code === "conflict" || state.code === "superseded");

  useEffect(() => onPending(pending), [onPending, pending]);

  const commonForm = () => {
    const data = new FormData();
    for (const [key, value] of Object.entries(common)) data.set(key, value);
    const requestKey =
      state.status === "error" && state.code !== "unavailable"
        ? crypto.randomUUID()
        : idempotencyKey;
    if (requestKey !== idempotencyKey) setIdempotencyKey(requestKey);
    data.set("idempotencyKey", requestKey);
    data.set("contextShownAt", readShownAt());
    data.set(
      "contextDialogOpenedAt",
      openedAt.current === null ? "" : String(openedAt.current),
    );
    data.set("contextFirstReasonCode", "");
    data.set("reasonText", note);
    return data;
  };
  const submit = (data: FormData) => {
    if (pending || uncertain) return;
    frozenRequest.current = data;
    startTransition(() => action(data));
  };
  const submitStandard = (code: CandidateReviewStandardReasonCode) => {
    if (props.variant !== "reject") return;
    const data = commonForm();
    chosenReason.current = tReject(`standards.${code}`);
    data.set("reasonKind", "standard");
    data.set("reasonCode", code);
    data.set("contextFirstReasonCode", code);
    data.set(
      "reasonCatalogVersion",
      String(props.reasons.standardCatalogVersion),
    );
    submit(data);
  };
  const submitBrain = (itemId: string) => {
    if (props.variant !== "reject" || props.reasons.brainVersionId === null)
      return;
    const data = commonForm();
    chosenReason.current =
      props.reasons.brain.find((reason) => reason.itemId === itemId)?.text ??
      null;
    data.set("reasonKind", "brain");
    data.set("reasonItemId", itemId);
    data.set("reasonVersionId", props.reasons.brainVersionId);
    submit(data);
  };
  const submitCustom = () => {
    const data = commonForm();
    chosenReason.current = null;
    data.set("reasonKind", "custom");
    submit(data);
  };
  const submitApproval = () => {
    if (!approvalValid) return;
    const data = commonForm();
    data.set("reasonCodes", picked.join(","));
    data.set(
      "reasonCatalogVersion",
      String(candidateReviewReasonCatalogVersion),
    );
    data.set("contextFirstReasonCode", firstPicked.current);
    submit(data);
  };
  const retry = () => {
    if (frozenRequest.current === null || pending) return;
    startTransition(() => action(frozenRequest.current!));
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
    if (!locked) submitApproval();
  };
  const errorDescription = () => {
    if (state.status !== "error") return "";
    if (state.existingDecision)
      return state.existingDecision.action === "approve"
        ? tDecision("errors.existingApproved")
        : tDecision("errors.existingRejected", {
            reason:
              state.existingDecision.reason ??
              tReject("savedReasonUnavailable"),
          });
    if (approving) {
      switch (state.code) {
        case "reason":
          return tDecision("approveDialog.errors.reason");
        case "forbidden":
          return tDecision("errors.forbidden");
        case "conflict":
          return tDecision("errors.conflict");
        case "superseded":
          return tDecision("errors.superseded");
        case "unavailable":
          return tDecision("errors.unavailable");
        default:
          return tDecision("errors.invalid");
      }
    }
    return tReject(`errors.${state.code}`);
  };

  const copy = approving
    ? {
        title: tDecision("approveDialog.title"),
        description: tDecision("approveDialog.description"),
        cancel: tDecision("approveDialog.cancel"),
        saving: tDecision("approveDialog.saving"),
      }
    : {
        title: tReject("title"),
        description: tReject("description"),
        cancel: tReject("cancel"),
        saving: tReject("saving"),
      };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending || uncertain) return;
        if (next) {
          openedAt.current = Date.now();
          firstPicked.current = "";
        } else if (approving) {
          // No tag is preselected the next time the dialog opens.
          setPicked([]);
          setNote("");
        }
        setOpen(next);
      }}
    >
      <DialogTrigger
        render={
          <Button
            variant={approving ? "default" : "outline"}
            size={triggerSize}
            disabled={disabled || pending}
            ref={triggerRef}
          />
        }
      >
        {triggerLabel ??
          (approving ? tDecision("approve") : tReject("trigger"))}
        {triggerHint}
      </DialogTrigger>
      <DialogContent
        closeDisabled={pending || uncertain}
        closeLabel={copy.cancel}
        initialFocus={approving ? firstTag : undefined}
      >
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        {props.variant === "approve" ? (
          <FieldGroup>
            <FieldSet aria-describedby={tagsHintId} disabled={locked}>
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
                disabled={locked}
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
            <FieldSet disabled={locked}>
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
              <FieldSet disabled={locked}>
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
                disabled={locked}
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
        {pending ? <p role="status">{copy.saving}</p> : null}
        {state.status === "error" ? (
          <Alert variant="destructive">
            <AlertTitle>
              {approving ? tDecision("errors.title") : tReject("errors.title")}
            </AlertTitle>
            <AlertDescription>
              {errorDescription()}
              {props.variant === "approve" && state.code === "superseded" ? (
                <span className="block">
                  <Link
                    className="underline underline-offset-2"
                    href={props.newestRunHref}
                  >
                    {tDecision("errors.supersededLink")}
                  </Link>
                </span>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={locked}
            onClick={() => {
              setOpen(false);
              if (approving) {
                setPicked([]);
                setNote("");
              }
            }}
          >
            {copy.cancel}
          </Button>
          {uncertain ? (
            <Button type="button" disabled={pending} onClick={retry}>
              {approving ? tDecision("retry") : tReject("retry")}
            </Button>
          ) : approving ? (
            <Button
              type="button"
              disabled={
                pending ||
                state.status === "success" ||
                settledElsewhere ||
                !approvalValid
              }
              onClick={submitApproval}
            >
              {tDecision("approveDialog.save")}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={
                pending || state.status === "success" || !customReasonValid
              }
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
