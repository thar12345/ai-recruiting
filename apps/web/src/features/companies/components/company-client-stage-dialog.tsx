"use client";

import { autonomousSourcingStageRoundOrder } from "@provena/domain";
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
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  idleCompanyClientStageActionState,
  type CompanyClientStageActionState,
  type CompanyClientStageField,
} from "@/features/companies/client-stage-action-state";
import { setClientCompanyStageAction } from "@/features/companies/client-stage-actions";
import type { CompanyClientStageCardView } from "@/features/companies/company-client-stage-data";

const noRound = "none";
const fieldOrder = [
  "headcount",
  "growthPercent",
  "latestRound",
  "fundingTotalUsd",
] as const satisfies readonly CompanyClientStageField[];

type FieldErrors = Partial<Record<CompanyClientStageField, true>>;

export type CompanyClientStageDialogProps = Readonly<{
  defaultOpen?: boolean;
  /** Called once the figures are saved; a refusal stays in the dialog. */
  onSaved?: () => void;
  trigger: ReactElement;
  view: CompanyClientStageCardView;
}>;

/** The figures as the form starts: what is stored, as text, with growth as a percent. */
function startingValues(view: CompanyClientStageCardView) {
  const stage = view.stage;
  return {
    fundingTotalUsd:
      stage?.fundingTotalUsd == null ? "" : String(stage.fundingTotalUsd),
    growthPercent:
      stage?.growthBasisPoints == null
        ? ""
        : String(stage.growthBasisPoints / 100),
    headcount: stage?.headcount == null ? "" : String(stage.headcount),
    // A round outside the order, such as a grant or an IPO, is not one the form can send, so it
    // starts as not known instead of a hidden value the select does not show.
    latestRound:
      stage?.latestRound != null &&
      (autonomousSourcingStageRoundOrder as readonly string[]).includes(
        stage.latestRound,
      )
        ? stage.latestRound
        : noRound,
  };
}

/**
 * Enter the client's size and funding. Every figure is optional, but a headcount, a round or a
 * total raised is needed: growth alone says nothing about size. The figures a Member enters are
 * kept and a provider's reading never replaces them.
 */
export function CompanyClientStageDialog({
  defaultOpen = false,
  onSaved,
  trigger,
  view,
}: CompanyClientStageDialogProps) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Company.clientStage.edit");
  const rounds = useTranslations("Product.Common.fundingRounds");
  const fieldId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [values, setValues] = useState(() => startingValues(view));
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  // One key for one successful intent: a refused attempt keeps its key so a retry cannot
  // duplicate work, and a saved stage starts a fresh one.
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );

  const [state, submit, pending] = useActionState(
    async (
      previous: CompanyClientStageActionState,
      formData: FormData,
    ): Promise<CompanyClientStageActionState> => {
      const result = await setClientCompanyStageAction(previous, formData);
      if (result.status === "success") {
        setIdempotencyKey(crypto.randomUUID());
        changeOpen(false);
        onSaved?.();
      }
      return result;
    },
    idleCompanyClientStageActionState,
  );

  const serverFieldErrors: FieldErrors =
    state.status === "error" && state.code === "invalid" && state.field !== null
      ? { [state.field]: true }
      : {};
  const shown: FieldErrors = { ...serverFieldErrors, ...clientErrors };
  const summaryCode =
    state.status === "error" &&
    !(state.code === "invalid" && state.field !== null)
      ? state.code
      : null;

  function changeOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    if (nextOpen) setValues(startingValues(view));
    setClientErrors({});
  }

  function change(field: CompanyClientStageField, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setClientErrors((current) => {
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  function validate(): FieldErrors {
    const errors: FieldErrors = {};
    if (!/^(?:\d{1,8})?$/u.test(values.headcount.trim())) {
      errors.headcount = true;
    }
    if (!/^(?:-?\d{1,7}(?:\.\d{1,2})?)?$/u.test(values.growthPercent.trim())) {
      errors.growthPercent = true;
    }
    if (!/^(?:\d{1,16})?$/u.test(values.fundingTotalUsd.trim())) {
      errors.fundingTotalUsd = true;
    }
    if (
      values.headcount.trim() === "" &&
      values.fundingTotalUsd.trim() === "" &&
      values.latestRound === noRound &&
      Object.keys(errors).length === 0
    ) {
      errors.headcount = true;
    }
    return errors;
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const errors = validate();
    setClientErrors(errors);
    const first = fieldOrder.find((field) => errors[field] !== undefined);
    if (first === undefined) return;
    event.preventDefault();
    document.getElementById(`${fieldId}-${first}`)?.focus();
  }

  function errorText(field: CompanyClientStageField): string | undefined {
    if (shown[field] === undefined) return undefined;
    if (
      field === "headcount" &&
      values.headcount.trim() === "" &&
      values.fundingTotalUsd.trim() === "" &&
      values.latestRound === noRound
    ) {
      return t("needOne");
    }
    return t(`errors.${field}`);
  }

  function summaryText(code: NonNullable<typeof summaryCode>): string {
    switch (code) {
      case "conflict":
        return t("summary.conflict");
      case "forbidden":
        return t("summary.forbidden");
      case "invalid":
        return t("summary.invalid");
      case "not-found":
        return t("summary.notFound");
      case "unavailable":
        return t("summary.unavailable");
    }
  }

  const headcountError = errorText("headcount");
  const growthError = errorText("growthPercent");
  const roundError = errorText("latestRound");
  const fundingError = errorText("fundingTotalUsd");

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={trigger}>
        {view.stage === null ? t("triggerEnter") : t("triggerEdit")}
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg" closeLabel={common("close")}>
        <DialogHeader>
          <DialogTitle>{t("title", { company: view.companyName })}</DialogTitle>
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
            value={view.lockVersion}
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
            name="latestRound"
            value={values.latestRound === noRound ? "" : values.latestRound}
            readOnly
          />

          <FieldGroup>
            <Field data-invalid={headcountError !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-headcount`}>
                {t("headcount.label")}
              </FieldLabel>
              <Input
                id={`${fieldId}-headcount`}
                aria-describedby={
                  headcountError === undefined
                    ? `${fieldId}-headcount-hint`
                    : `${fieldId}-headcount-hint ${fieldId}-headcount-error`
                }
                aria-invalid={headcountError !== undefined}
                autoComplete="off"
                disabled={pending}
                inputMode="numeric"
                name="headcount"
                value={values.headcount}
                onChange={(event) => change("headcount", event.target.value)}
              />
              <FieldDescription id={`${fieldId}-headcount-hint`}>
                {t("headcount.description")}
              </FieldDescription>
              <FieldError id={`${fieldId}-headcount-error`}>
                {headcountError}
              </FieldError>
            </Field>

            <Field data-invalid={growthError !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-growthPercent`}>
                {t("growth.label")}
              </FieldLabel>
              <Input
                id={`${fieldId}-growthPercent`}
                aria-describedby={
                  growthError === undefined
                    ? `${fieldId}-growthPercent-hint`
                    : `${fieldId}-growthPercent-hint ${fieldId}-growthPercent-error`
                }
                aria-invalid={growthError !== undefined}
                autoComplete="off"
                disabled={pending}
                inputMode="decimal"
                name="growthPercent"
                value={values.growthPercent}
                onChange={(event) =>
                  change("growthPercent", event.target.value)
                }
              />
              <FieldDescription id={`${fieldId}-growthPercent-hint`}>
                {t("growth.description")}
              </FieldDescription>
              <FieldError id={`${fieldId}-growthPercent-error`}>
                {growthError}
              </FieldError>
            </Field>

            <Field data-invalid={roundError !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-latestRound`}>
                {t("round.label")}
              </FieldLabel>
              <Select
                disabled={pending}
                items={[
                  { label: t("round.none"), value: noRound },
                  ...autonomousSourcingStageRoundOrder.map((round) => ({
                    label: rounds(`${round}`),
                    value: round,
                  })),
                ]}
                value={values.latestRound}
                onValueChange={(next) => {
                  if (typeof next === "string") change("latestRound", next);
                }}
              >
                <SelectTrigger
                  id={`${fieldId}-latestRound`}
                  aria-describedby={
                    roundError === undefined
                      ? undefined
                      : `${fieldId}-latestRound-error`
                  }
                  aria-invalid={roundError !== undefined}
                  className="w-full"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={noRound}>{t("round.none")}</SelectItem>
                    {autonomousSourcingStageRoundOrder.map((round) => (
                      <SelectItem key={round} value={round}>
                        {rounds(`${round}`)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <FieldError id={`${fieldId}-latestRound-error`}>
                {roundError}
              </FieldError>
            </Field>

            <Field data-invalid={fundingError !== undefined}>
              <FieldLabel htmlFor={`${fieldId}-fundingTotalUsd`}>
                {t("funding.label")}
              </FieldLabel>
              <Input
                id={`${fieldId}-fundingTotalUsd`}
                aria-describedby={
                  fundingError === undefined
                    ? `${fieldId}-fundingTotalUsd-hint`
                    : `${fieldId}-fundingTotalUsd-hint ${fieldId}-fundingTotalUsd-error`
                }
                aria-invalid={fundingError !== undefined}
                autoComplete="off"
                disabled={pending}
                inputMode="numeric"
                name="fundingTotalUsd"
                value={values.fundingTotalUsd}
                onChange={(event) =>
                  change("fundingTotalUsd", event.target.value)
                }
              />
              <FieldDescription id={`${fieldId}-fundingTotalUsd-hint`}>
                {t("funding.description")}
              </FieldDescription>
              <FieldError id={`${fieldId}-fundingTotalUsd-error`}>
                {fundingError}
              </FieldError>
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
