"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CircleAlertIcon, ShieldBanIcon } from "lucide-react";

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
import { Textarea } from "@/components/ui/textarea";
import {
  suppressionErrorField,
  type SuppressionFormFields,
  type SuppressionSubmission,
} from "@/features/companies/suppression-entries";

export type AddSuppressionDialogProps = Readonly<{
  companyName: string;
  defaultOpen?: boolean;
  pending?: boolean;
  errorField: SuppressionFormFields | null;
  errorMessage: string | null;
  onDismissError: () => void;
  onSubmit: (form: {
    displayName: string;
    email: string;
    linkedInUrl: string;
    reasonNote: string;
  }) => SuppressionSubmission | null | Promise<SuppressionSubmission | null>;
  trigger: ReactNode;
}>;

/**
 * Screen `2y` — add to suppression list. One modal, opened from the Company
 * page's suppression card. Name plus an email and/or a LinkedIn URL: either
 * identifier is enough and both are allowed (V1-OUT-25).
 */
export function AddSuppressionDialog({
  companyName,
  defaultOpen = false,
  pending = false,
  errorField,
  errorMessage,
  onDismissError,
  onSubmit,
  trigger,
}: AddSuppressionDialogProps) {
  const common = useTranslations("Product.Common");
  const t = useTranslations("Product.Company.suppression");
  const fieldId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const confirmText = t(pending ? "dialog.saving" : "dialog.confirm");
  const formRef = useRef<HTMLFormElement>(null);

  function changeOpen(nextOpen: boolean) {
    if (pending) return;
    setOpen(nextOpen);
    if (!nextOpen) {
      onDismissError();
      formRef.current?.reset();
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    if (pending) return;
    const submitted = onSubmit({
      displayName: String(data.get("displayName") ?? ""),
      email: String(data.get("email") ?? ""),
      linkedInUrl: String(data.get("linkedInUrl") ?? ""),
      reasonNote: String(data.get("reasonNote") ?? ""),
    });

    function finish(result: SuppressionSubmission | null) {
      if (result === null) return;
      if (result.ok) {
        setOpen(false);
        onDismissError();
        formRef.current?.reset();
        return;
      }
      const invalid = form.elements.namedItem(
        suppressionErrorField(result.error),
      );
      if (invalid instanceof HTMLElement) invalid.focus();
    }
    if (submitted instanceof Promise) void submitted.then(finish);
    else finish(submitted);
  }

  function fieldProps(field: SuppressionFormFields) {
    const invalid = errorField === field;
    return {
      "aria-describedby": invalid ? errorId : undefined,
      "aria-invalid": invalid,
      id: `${fieldId}-${field}`,
      name: field,
      disabled: pending,
    } as const;
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger render={<Button size="sm" disabled={pending} />}>
        {trigger}
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-lg"
        closeLabel={t("dialog.close")}
        closeDisabled={pending}
        aria-busy={pending}
      >
        <DialogHeader>
          <DialogTitle>{t("dialog.title")}</DialogTitle>
          <DialogDescription>
            {t("dialog.description", { company: companyName })}
          </DialogDescription>
        </DialogHeader>

        <form
          ref={formRef}
          className="flex flex-col gap-4"
          noValidate
          onSubmit={handleSubmit}
          aria-busy={pending}
          data-outreach-mutation
        >
          <FieldGroup>
            <Field data-invalid={errorField === "displayName"}>
              <FieldLabel htmlFor={`${fieldId}-displayName`}>
                {t("form.name")}
              </FieldLabel>
              <Input {...fieldProps("displayName")} autoComplete="off" />
            </Field>

            <Field data-invalid={errorField === "email"}>
              <FieldLabel htmlFor={`${fieldId}-email`}>
                {t("form.email")}
              </FieldLabel>
              <Input
                {...fieldProps("email")}
                autoComplete="off"
                inputMode="email"
                placeholder={t("form.emailPlaceholder")}
              />
            </Field>

            <Field data-invalid={errorField === "linkedInUrl"}>
              <FieldLabel htmlFor={`${fieldId}-linkedInUrl`}>
                {t("form.linkedInUrl")}
              </FieldLabel>
              <Input
                {...fieldProps("linkedInUrl")}
                autoComplete="off"
                inputMode="url"
                placeholder={t("form.linkedInUrlPlaceholder")}
              />
              <FieldDescription>{t("form.identifierHint")}</FieldDescription>
            </Field>

            <Field data-invalid={errorField === "reasonNote"}>
              <FieldLabel htmlFor={`${fieldId}-reasonNote`}>
                {t("form.reason")}
              </FieldLabel>
              <Textarea {...fieldProps("reasonNote")} rows={2} />
              <FieldDescription>{t("form.reasonHint")}</FieldDescription>
            </Field>
          </FieldGroup>

          {errorMessage === null ? null : (
            <FieldError id={errorId} role="alert" aria-live="assertive">
              {errorMessage}
            </FieldError>
          )}

          <Alert variant="warning">
            <CircleAlertIcon aria-hidden="true" />
            <AlertDescription>{t("dialog.consequence")}</AlertDescription>
          </Alert>

          <DialogFooter>
            <DialogClose
              disabled={pending}
              render={<Button variant="outline" type="button" />}
            >
              {common("cancel")}
            </DialogClose>
            <Button type="submit" disabled={pending}>
              <ShieldBanIcon data-icon="inline-start" aria-hidden="true" />
              {confirmText}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
