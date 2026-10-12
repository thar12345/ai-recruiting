"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  candidateStageReasonMaxLength,
  validateCandidateStageReason,
  type CandidateStageTarget,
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
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { recordCandidateStageAction } from "@/features/roles/candidate-stage-actions";
import {
  idleCandidateStageActionState,
  type CandidateStageActionState,
} from "@/features/roles/candidate-stage-action-state";
import { candidateStageCopyKey } from "@/features/roles/candidate-stages-view-model";

async function safelyRecordStage(
  state: CandidateStageActionState,
  formData: FormData,
): Promise<CandidateStageActionState> {
  try {
    return await recordCandidateStageAction(state, formData);
  } catch (error) {
    unstable_rethrow(error);
    return { status: "error", code: "unavailable" };
  }
}

/** The value a `datetime-local` input holds for an instant, in local time. */
function localInputValue(instant: Date): string {
  const shifted = new Date(
    instant.getTime() - instant.getTimezoneOffset() * 60_000,
  );
  return shifted.toISOString().slice(0, 16);
}

export type CandidateStageControlsProps = Readonly<{
  roleId: string;
  candidacyId: string;
  fullName: string;
  expectedLockVersion: string;
  nextState: CandidateStageTarget;
}>;

/**
 * Record one stage or outcome for an introduced candidate. A confirmed save
 * closes the dialog and states what was recorded; a refusal stays in the dialog, and
 * an unconfirmed one is retried under the same key so it can never be
 * recorded twice.
 */
export function CandidateStageControls({
  roleId,
  candidacyId,
  fullName,
  expectedLockVersion,
  nextState,
}: CandidateStageControlsProps) {
  const t = useTranslations("Product.Role.candidates.progress");
  const dialog = useTranslations("Product.Role.candidates.progress.dialog");
  const errors = useTranslations("Product.Role.candidates.progress.errors");
  const states = useTranslations("Product.Role.candidates.states");
  const common = useTranslations("Product.Common");
  const router = useRouter();
  const [state, action, actionPending] = useActionState<
    CandidateStageActionState,
    FormData
  >(safelyRecordStage, idleCandidateStageActionState);
  const [transitionPending, startTransition] = useTransition();
  const pending = actionPending || transitionPending;
  const [open, setOpen] = useState(false);
  const [occurredAt, setOccurredAt] = useState("");
  const [latestAllowed, setLatestAllowed] = useState("");
  const [note, setNote] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const frozenRequest = useRef<FormData | null>(null);
  const handledState = useRef<CandidateStageActionState | null>(null);
  const uncertain = state.status === "error" && state.code === "unavailable";
  const staleView =
    state.status === "error" &&
    (state.code === "conflict" || state.code === "illegal");
  const noteCount = Array.from(note).length;
  const noteValid = validateCandidateStageReason(note).ok;
  const occurredAtValid =
    occurredAt !== "" &&
    !Number.isNaN(new Date(occurredAt).getTime()) &&
    (latestAllowed === "" || occurredAt <= latestAllowed);

  useEffect(() => {
    if (state.status !== "success" || handledState.current === state) return;
    handledState.current = state;
    setNote("");
    setOpen(false);
    setIdempotencyKey(crypto.randomUUID());
  }, [state]);

  const openChanged = (next: boolean) => {
    if (pending || uncertain) return;
    if (next) {
      const now = new Date();
      setOccurredAt(localInputValue(now));
      setLatestAllowed(localInputValue(now));
    }
    setOpen(next);
  };

  const submit = () => {
    if (pending || uncertain || !occurredAtValid || !noteValid) return;
    const requestKey =
      state.status === "error" && state.code !== "unavailable"
        ? crypto.randomUUID()
        : idempotencyKey;
    if (requestKey !== idempotencyKey) setIdempotencyKey(requestKey);
    const data = new FormData();
    data.set("roleId", roleId);
    data.set("candidacyId", candidacyId);
    data.set("toState", nextState);
    data.set("expectedLockVersion", expectedLockVersion);
    data.set("occurredAt", new Date(occurredAt).toISOString());
    data.set("reason", note);
    data.set("idempotencyKey", requestKey);
    frozenRequest.current = data;
    startTransition(() => action(data));
  };
  const retry = () => {
    if (frozenRequest.current === null || pending) return;
    startTransition(() => action(frozenRequest.current!));
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <Dialog open={open} onOpenChange={openChanged}>
        <DialogTrigger
          render={
            <Button
              variant="outline"
              size="sm"
              disabled={pending}
              aria-label={t("recordFor", {
                stage: states(candidateStageCopyKey[nextState]),
                name: fullName,
              })}
            />
          }
        >
          {t(`record.${candidateStageCopyKey[nextState]}`)}
        </DialogTrigger>
        <DialogContent
          closeDisabled={pending || uncertain}
          closeLabel={common("cancel")}
        >
          <DialogHeader>
            <DialogTitle>
              {dialog("title", {
                stage: states(candidateStageCopyKey[nextState]),
                name: fullName,
              })}
            </DialogTitle>
            <DialogDescription>
              {dialog("description", { name: fullName })}
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel
                htmlFor={`candidate-stage-time-${candidacyId}-${nextState}`}
              >
                {dialog("occurredAtLabel")}
              </FieldLabel>
              <Input
                id={`candidate-stage-time-${candidacyId}-${nextState}`}
                type="datetime-local"
                value={occurredAt}
                max={latestAllowed === "" ? undefined : latestAllowed}
                disabled={pending || uncertain}
                aria-invalid={occurredAt !== "" && !occurredAtValid}
                aria-describedby={`candidate-stage-time-hint-${candidacyId}-${nextState}`}
                onChange={(event) => setOccurredAt(event.target.value)}
              />
              <FieldDescription
                id={`candidate-stage-time-hint-${candidacyId}-${nextState}`}
              >
                {dialog("occurredAtDescription")}
              </FieldDescription>
            </Field>
            <Field data-invalid={!noteValid}>
              <FieldLabel
                htmlFor={`candidate-stage-note-${candidacyId}-${nextState}`}
              >
                {dialog("reasonLabel")}
              </FieldLabel>
              <Textarea
                id={`candidate-stage-note-${candidacyId}-${nextState}`}
                value={note}
                disabled={pending || uncertain}
                aria-invalid={!noteValid}
                aria-describedby={`candidate-stage-note-count-${candidacyId}-${nextState}`}
                placeholder={dialog("reasonPlaceholder")}
                onChange={(event) => setNote(event.target.value)}
              />
              <FieldDescription
                id={`candidate-stage-note-count-${candidacyId}-${nextState}`}
              >
                {dialog("characterCount", {
                  count: noteCount,
                  maximum: candidateStageReasonMaxLength,
                })}
              </FieldDescription>
            </Field>
          </FieldGroup>
          {pending ? <p role="status">{dialog("saving")}</p> : null}
          {state.status === "error" ? (
            <Alert variant="destructive">
              <AlertTitle>{errors("title")}</AlertTitle>
              <AlertDescription>
                {errors(state.code)}
                {staleView ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={() => router.refresh()}
                  >
                    {errors("reload")}
                  </Button>
                ) : null}
              </AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={pending || uncertain}
              onClick={() => openChanged(false)}
            >
              {common("cancel")}
            </Button>
            {uncertain ? (
              <Button type="button" disabled={pending} onClick={retry}>
                {dialog("retry")}
              </Button>
            ) : (
              <Button
                type="button"
                disabled={pending || !occurredAtValid || !noteValid}
                onClick={submit}
              >
                {dialog("save")}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <p role="status" className="type-caption text-muted-foreground">
        {state.status === "success"
          ? dialog("saved", {
              stage: states(candidateStageCopyKey[state.saved.toState]),
              name: fullName,
            })
          : null}
      </p>
    </div>
  );
}
