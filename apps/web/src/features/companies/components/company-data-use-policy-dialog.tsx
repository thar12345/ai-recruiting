"use client";

import { isDataUseBasisCode, isTrainingUse } from "@provena/domain";
import type { DataUseBasisCode, TrainingUse } from "@provena/domain";
import { CircleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useActionState,
  useId,
  useState,
  type FormEvent,
  type ReactElement,
} from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { CompanyDataUsePolicyCardView } from "@/features/companies/company-data-use-policy-data";
import {
  idleCompanyDataUsePolicyActionState,
  type CompanyDataUsePolicyActionState,
  type CompanyDataUsePolicyField,
} from "@/features/companies/data-use-policy-action-state";
import { recordCompanyDataUsePolicyAction } from "@/features/companies/data-use-policy-actions";

const trainingUseOptions = ["allowed", "denied", "unknown"] as const;
const basisOptions = [
  "onboarding_clause",
  "contract_amendment",
  "client_instruction",
  "correction",
] as const;
const maximumDocumentReferenceLength = 500;
const maximumNoteLength = 2_000;

type FieldErrorCode = "required" | "invalid" | "tooLong";
type FieldErrors = Partial<Record<CompanyDataUsePolicyField, FieldErrorCode>>;

export type CompanyDataUsePolicyDialogProps = Readonly<{
  defaultOpen?: boolean;
  /** Called once a policy is recorded; a refusal stays in the dialog. */
  onRecorded?: () => void;
  view: Pick<
    CompanyDataUsePolicyCardView,
    "companyId" | "companyLockVersion" | "companySlug" | "todayIsoDate"
  >;
  trigger: ReactElement;
}>;

/**
 * Record one data-use policy. Training use and its basis are explicit choices
 * with no default, so a policy is never recorded by accident, and the
 * effective day cannot pass today because the history is a record of what was
 * agreed, not of what is planned.
 */
export function CompanyDataUsePolicyDialog({
  defaultOpen = false,
  onRecorded,
  trigger,
  view,
}: CompanyDataUsePolicyDialogProps) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Company.dataUse.record");
  const basisLabels = useTranslations("Product.Company.dataUse.basis");
  const fieldId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [trainingUse, setTrainingUse] = useState<TrainingUse | null>(null);
  const [basisCode, setBasisCode] = useState<DataUseBasisCode | null>(null);
  const [effectiveFrom, setEffectiveFrom] = useState(view.todayIsoDate);
  const [documentReference, setDocumentReference] = useState("");
  const [note, setNote] = useState("");
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  // One key for one successful intent: a refused attempt keeps its key so a
  // retry cannot duplicate work, and a recorded policy starts a fresh one.
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

  const [state, submit, pending] = useActionState(
    async (
      previous: CompanyDataUsePolicyActionState,
      formData: FormData,
    ): Promise<CompanyDataUsePolicyActionState> => {
      const result = await recordCompanyDataUsePolicyAction(previous, formData);
      if (result.status === "success") {
        setIdempotencyKey(crypto.randomUUID());
        changeOpen(false);
        onRecorded?.();
      }
      return result;
    },
    idleCompanyDataUsePolicyActionState,
  );

  const serverFieldErrors: FieldErrors =
    state.status === "error" && state.code === "invalid" && state.field !== null
      ? { [state.field]: "invalid" }
      : {};
  const shownErrors: FieldErrors = { ...serverFieldErrors, ...clientErrors };
  const summaryCode =
    state.status === "error" &&
    !(state.code === "invalid" && state.field !== null)
      ? state.code
      : null;

  function reset() {
    setTrainingUse(null);
    setBasisCode(null);
    setEffectiveFrom(view.todayIsoDate);
    setDocumentReference("");
    setNote("");
    setClientErrors({});
  }

  function changeOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) reset();
  }

  function clearError(field: CompanyDataUsePolicyField) {
    setClientErrors((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    if (trainingUse === null) errors.trainingUse = "required";
    if (basisCode === null) errors.basisCode = "required";
    if (effectiveFrom === "") errors.effectiveFrom = "required";
    else if (effectiveFrom > view.todayIsoDate)
      errors.effectiveFrom = "invalid";
    if (documentReference.trim().length > maximumDocumentReferenceLength) {
      errors.documentReference = "tooLong";
    }
    if (note.trim().length > maximumNoteLength) errors.note = "tooLong";
    return errors;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const errors = validate();
    setClientErrors(errors);
    const first = (
      [
        "trainingUse",
        "basisCode",
        "effectiveFrom",
        "documentReference",
        "note",
      ] as const
    ).find((field) => errors[field] !== undefined);
    if (first === undefined) return;
    event.preventDefault();
    document.getElementById(`${fieldId}-${first}`)?.focus();
  }

  function errorText(field: CompanyDataUsePolicyField): string | undefined {
    const code = shownErrors[field];
    if (code === undefined) return undefined;
    switch (field) {
      case "trainingUse":
        return t("trainingUse.error");
      case "basisCode":
        return t("basis.error");
      case "effectiveFrom":
        return code === "required"
          ? t("effectiveFrom.required")
          : t("effectiveFrom.invalid");
      case "documentReference":
        return t("document.invalid");
      case "note":
        return t("note.invalid");
    }
  }

  function summaryText(code: NonNullable<typeof summaryCode>): string {
    switch (code) {
      case "company-inactive":
        return t("errors.companyInactive");
      case "conflict":
        return t("errors.conflict");
      case "forbidden":
        return t("errors.forbidden");
      case "invalid":
        return t("errors.invalid");
      case "not-found":
        return t("errors.notFound");
      case "unavailable":
        return t("errors.unavailable");
    }
  }

  const trainingUseError = errorText("trainingUse");
  const basisError = errorText("basisCode");
  const effectiveFromError = errorText("effectiveFrom");
  const documentReferenceError = errorText("documentReference");
  const noteError = errorText("note");

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={trigger}>{t("trigger")}</DialogTrigger>
      <DialogContent className="sm:max-w-lg" closeLabel={common("close")}>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <form
          action={submit}
          className="flex min-w-0 flex-col gap-4"
          noValidate
          onSubmit={handleSubmit}
        >
          <input type="hidden" name="companyId" value={view.companyId} />
          <input type="hidden" name="companySlug" value={view.companySlug} />
          <input
            type="hidden"
            name="expectedLockVersion"
            value={view.companyLockVersion}
            readOnly
          />
          <input
            type="hidden"
            name="idempotencyKey"
            value={idempotencyKey}
            readOnly
          />
          <input
            type="hidden"
            name="trainingUse"
            value={trainingUse ?? ""}
            readOnly
          />
          <input
            type="hidden"
            name="basisCode"
            value={basisCode ?? ""}
            readOnly
          />

          <FieldGroup>
            <FieldSet data-invalid={trainingUseError !== undefined}>
              <FieldLegend variant="label">
                {t("trainingUse.label")}
              </FieldLegend>
              <RadioGroup
                id={`${fieldId}-trainingUse`}
                aria-describedby={
                  trainingUseError === undefined
                    ? undefined
                    : `${fieldId}-trainingUse-error`
                }
                aria-invalid={trainingUseError !== undefined}
                aria-required="true"
                disabled={pending}
                value={trainingUse ?? ""}
                onValueChange={(next) => {
                  if (isTrainingUse(next)) setTrainingUse(next);
                  clearError("trainingUse");
                }}
              >
                {trainingUseOptions.map((option) => (
                  <Field key={option} orientation="horizontal">
                    <RadioGroupItem
                      id={`${fieldId}-trainingUse-${option}`}
                      value={option}
                    />
                    <FieldContent>
                      <FieldLabel htmlFor={`${fieldId}-trainingUse-${option}`}>
                        {t(`trainingUse.options.${option}.label`)}
                      </FieldLabel>
                      <FieldDescription>
                        {t(`trainingUse.options.${option}.description`)}
                      </FieldDescription>
                    </FieldContent>
                  </Field>
                ))}
              </RadioGroup>
              <FieldError id={`${fieldId}-trainingUse-error`}>
                {trainingUseError}
              </FieldError>
            </FieldSet>

            <Field data-invalid={basisError !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-basisCode`}>
                {t("basis.label")}
              </FieldLabel>
              <Select
                disabled={pending}
                items={basisOptions.map((option) => ({
                  label: basisLabels(option),
                  value: option,
                }))}
                value={basisCode}
                onValueChange={(next) => {
                  if (isDataUseBasisCode(next)) setBasisCode(next);
                  clearError("basisCode");
                }}
              >
                <SelectTrigger
                  id={`${fieldId}-basisCode`}
                  aria-describedby={
                    basisError === undefined
                      ? undefined
                      : `${fieldId}-basisCode-error`
                  }
                  aria-invalid={basisError !== undefined}
                  aria-required="true"
                  className="w-full"
                >
                  <SelectValue placeholder={t("basis.placeholder")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {basisOptions.map((option) => (
                      <SelectItem key={option} value={option}>
                        {basisLabels(option)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldError id={`${fieldId}-basisCode-error`}>
                {basisError}
              </FieldError>
            </Field>

            <Field data-invalid={effectiveFromError !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-effectiveFrom`}>
                {t("effectiveFrom.label")}
              </FieldLabel>
              <Input
                id={`${fieldId}-effectiveFrom`}
                aria-describedby={
                  effectiveFromError === undefined
                    ? `${fieldId}-effectiveFrom-hint`
                    : `${fieldId}-effectiveFrom-hint ${fieldId}-effectiveFrom-error`
                }
                aria-invalid={effectiveFromError !== undefined}
                aria-required="true"
                disabled={pending}
                max={view.todayIsoDate}
                name="effectiveFrom"
                type="date"
                value={effectiveFrom}
                onChange={(event) => {
                  setEffectiveFrom(event.target.value);
                  clearError("effectiveFrom");
                }}
              />
              <FieldDescription id={`${fieldId}-effectiveFrom-hint`}>
                {t("effectiveFrom.description")}
              </FieldDescription>
              <FieldError id={`${fieldId}-effectiveFrom-error`}>
                {effectiveFromError}
              </FieldError>
            </Field>

            <Field data-invalid={documentReferenceError !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-documentReference`}>
                {t("document.label")}
              </FieldLabel>
              <Input
                id={`${fieldId}-documentReference`}
                aria-describedby={
                  documentReferenceError === undefined
                    ? `${fieldId}-documentReference-hint`
                    : `${fieldId}-documentReference-hint ${fieldId}-documentReference-error`
                }
                aria-invalid={documentReferenceError !== undefined}
                autoComplete="off"
                disabled={pending}
                maxLength={maximumDocumentReferenceLength + 1}
                name="documentReference"
                value={documentReference}
                onChange={(event) => {
                  setDocumentReference(event.target.value);
                  clearError("documentReference");
                }}
              />
              <FieldDescription id={`${fieldId}-documentReference-hint`}>
                {t("document.description")}
              </FieldDescription>
              <FieldError id={`${fieldId}-documentReference-error`}>
                {documentReferenceError}
              </FieldError>
            </Field>

            <Field data-invalid={noteError !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-note`}>
                {t("note.label")}
              </FieldLabel>
              <Textarea
                id={`${fieldId}-note`}
                aria-describedby={
                  noteError === undefined ? undefined : `${fieldId}-note-error`
                }
                aria-invalid={noteError !== undefined}
                disabled={pending}
                maxLength={maximumNoteLength + 1}
                name="note"
                rows={3}
                value={note}
                onChange={(event) => {
                  setNote(event.target.value);
                  clearError("note");
                }}
              />
              <FieldError id={`${fieldId}-note-error`}>{noteError}</FieldError>
            </Field>
          </FieldGroup>

          {summaryCode === null ? null : (
            <Alert variant="destructive" role="alert">
              <CircleAlertIcon aria-hidden="true" />
              <AlertDescription>{summaryText(summaryCode)}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <DialogClose render={<Button variant="outline" type="button" />}>
              {common("cancel")}
            </DialogClose>
            <Button type="submit" disabled={pending} aria-busy={pending}>
              {pending ? t("submitting") : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
