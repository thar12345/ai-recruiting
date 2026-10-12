"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type Ref,
} from "react";
import { useTranslations } from "next-intl";
import { unstable_rethrow } from "next/navigation";
import {
  candidateReviewReasonTextMaxLength,
  validateCandidateReviewRejectionReason,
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
import { rejectCandidateFromResultsAction } from "@/features/roles/candidate-decision-actions";
import type { CandidateDecisionActionState } from "@/features/roles/candidate-decision-action-state";
import type {
  SourcingResultsDecisionView,
  SourcingResultsReviewRunView,
} from "@/features/roles/sourcing-results-view-model";

async function safelyRejectCandidate(
  state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  try {
    return await rejectCandidateFromResultsAction(state, formData);
  } catch (error) {
    unstable_rethrow(error);
    return { status: "error", code: "unavailable" };
  }
}

type Common = Readonly<{
  roleId: string;
  runId: string;
  resultId: string;
  candidacyId: string;
  profileSnapshotId: string;
  strategyVersionId: string;
  expectedLockVersion: string;
  expectedReviewDisposition: "pending" | "skipped";
}>;

/**
 * Reject with a required reason: a review standard, a current Role Brain
 * anti-pattern, or custom text. A confirmed save closes the dialog and reports
 * the stored decision; it never navigates.
 */
export function CandidateRejectionDialog({
  common,
  reasons,
  disabled,
  onPending,
  onRecorded,
  triggerHint,
  triggerRef,
  triggerSize = "default",
}: {
  common: Common;
  reasons: SourcingResultsReviewRunView["rejectionReasons"];
  disabled: boolean;
  onPending: (pending: boolean) => void;
  onRecorded: (decision: SourcingResultsDecisionView) => void;
  /** A keyboard hint shown after the trigger's label. */
  triggerHint?: ReactNode | undefined;
  /** Reaches the trigger button, so a shortcut can open the dialog. */
  triggerRef?: Ref<HTMLButtonElement> | undefined;
  triggerSize?: "sm" | "default";
}) {
  const t = useTranslations("Product.rejection");
  const [state, action, actionPending] = useActionState<
    CandidateDecisionActionState,
    FormData
  >(safelyRejectCandidate, { status: "idle" });
  const [transitionPending, startTransition] = useTransition();
  const pending = actionPending || transitionPending;
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const frozenRequest = useRef<FormData | null>(null);
  // The words of the reason the Member chose. The command snapshots a Role
  // Brain reason from the item itself, so the receipt cannot supply them.
  const chosenReason = useRef<string | null>(null);
  const recordedState = useRef<CandidateDecisionActionState | null>(null);
  const uncertain = state.status === "error" && state.code === "unavailable";
  const customReasonValid = validateCandidateReviewRejectionReason({
    kind: "custom",
    text: note,
  }).ok;

  useEffect(() => onPending(pending), [onPending, pending]);
  useEffect(() => {
    if (state.status !== "success" || recordedState.current === state) return;
    recordedState.current = state;
    onRecorded({
      ...state.decision,
      reasonText: state.decision.reasonText ?? chosenReason.current,
    });
    setNote("");
    setOpen(false);
  }, [onRecorded, state]);

  const commonForm = () => {
    const data = new FormData();
    for (const [key, value] of Object.entries(common)) data.set(key, value);
    const requestKey =
      state.status === "error" && state.code !== "unavailable"
        ? crypto.randomUUID()
        : idempotencyKey;
    if (requestKey !== idempotencyKey) setIdempotencyKey(requestKey);
    data.set("idempotencyKey", requestKey);
    data.set("reasonText", note);
    return data;
  };
  const submit = (data: FormData) => {
    if (pending || uncertain) return;
    frozenRequest.current = data;
    startTransition(() => action(data));
  };
  const submitStandard = (code: CandidateReviewStandardReasonCode) => {
    const data = commonForm();
    chosenReason.current = t(`standards.${code}`);
    data.set("reasonKind", "standard");
    data.set("reasonCode", code);
    data.set("reasonCatalogVersion", String(reasons.standardCatalogVersion));
    submit(data);
  };
  const submitBrain = (itemId: string) => {
    if (reasons.brainVersionId === null) return;
    const data = commonForm();
    chosenReason.current =
      reasons.brain.find((reason) => reason.itemId === itemId)?.text ?? null;
    data.set("reasonKind", "brain");
    data.set("reasonItemId", itemId);
    data.set("reasonVersionId", reasons.brainVersionId);
    submit(data);
  };
  const submitCustom = () => {
    const data = commonForm();
    chosenReason.current = null;
    data.set("reasonKind", "custom");
    submit(data);
  };
  const retry = () => {
    if (frozenRequest.current === null || pending) return;
    startTransition(() => action(frozenRequest.current!));
  };
  const errorDescription = () => {
    if (state.status !== "error") return "";
    if (state.existingDecision)
      return state.existingDecision.action === "approve"
        ? t("errors.existingApproved")
        : t("errors.existingRejected", {
            reason:
              state.existingDecision.reason ?? t("savedReasonUnavailable"),
          });
    return t(`errors.${state.code}`);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending && !uncertain) setOpen(next);
      }}
    >
      <DialogTrigger
        ref={triggerRef}
        render={
          <Button
            variant="outline"
            size={triggerSize}
            disabled={disabled || pending}
          />
        }
      >
        {t("trigger")}
        {triggerHint}
      </DialogTrigger>
      <DialogContent
        closeDisabled={pending || uncertain}
        closeLabel={t("cancel")}
      >
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <FieldSet
            disabled={pending || uncertain || state.status === "success"}
          >
            <FieldLegend variant="label">{t("standardsTitle")}</FieldLegend>
            <div className="flex flex-col gap-2">
              {reasons.standards.map((code) => (
                <Button
                  key={code}
                  type="button"
                  variant="outline"
                  className="h-auto w-full justify-start text-left whitespace-normal"
                  onClick={() => submitStandard(code)}
                >
                  {t(`standards.${code}`)}
                </Button>
              ))}
            </div>
          </FieldSet>
          {reasons.brain.length > 0 ? (
            <FieldSet
              disabled={pending || uncertain || state.status === "success"}
            >
              <FieldLegend variant="label">{t("brainTitle")}</FieldLegend>
              <FieldDescription>{t("brainDescription")}</FieldDescription>
              <div className="flex flex-col gap-2">
                {reasons.brain.map((reason) => (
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
          <Field
            data-invalid={state.status === "error" && state.code === "reason"}
          >
            <FieldLabel htmlFor="candidate-rejection-note">
              {t("customLabel")}
            </FieldLabel>
            <Textarea
              id="candidate-rejection-note"
              value={note}
              disabled={pending || uncertain || state.status === "success"}
              aria-invalid={state.status === "error" && state.code === "reason"}
              onChange={(event) => setNote(event.target.value)}
              placeholder={t("customPlaceholder")}
            />
            <FieldDescription>{t("customDescription")}</FieldDescription>
            <FieldDescription>
              {t("characterCount", {
                count: Array.from(note).length,
                maximum: candidateReviewReasonTextMaxLength,
              })}
            </FieldDescription>
          </Field>
        </FieldGroup>
        {pending ? <p role="status">{t("saving")}</p> : null}
        {state.status === "error" ? (
          <Alert variant="destructive">
            <AlertTitle>{t("errors.title")}</AlertTitle>
            <AlertDescription>{errorDescription()}</AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={pending || uncertain || state.status === "success"}
            onClick={() => setOpen(false)}
          >
            {t("cancel")}
          </Button>
          {uncertain ? (
            <Button type="button" disabled={pending} onClick={retry}>
              {t("retry")}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={
                pending || state.status === "success" || !customReasonValid
              }
              onClick={submitCustom}
            >
              {t("save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
