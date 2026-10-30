"use client";

import { useActionState, useId, useState } from "react";
import {
  isValidRoleCompanyName,
  isValidOptionalRoleCompanyPrimaryDomain,
} from "@provena/domain";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { useTranslations } from "next-intl";
import { PlusIcon } from "lucide-react";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { createCompanyAction } from "../company-creation-actions";
import {
  idleCompanyCreationActionState,
  type CompanyCreationActionState,
} from "../company-creation-action-state";

export function NewCompanyDialog() {
  const t = useTranslations("Product.Companies.create");
  const company = useTranslations("Product.Roles.create.company");
  const common = useTranslations("Product.Common");
  const id = useId();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [trainingAllowed, setTrainingAllowed] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [state, submit, pending] = useActionState(
    async (previous: CompanyCreationActionState, form: FormData) => {
      const result = await createCompanyAction(previous, form);
      if (result.status === "success") {
        setName("");
        setDomain("");
        setTrainingAllowed(false);
        setIdempotencyKey(crypto.randomUUID());
        setOpen(false);
        router.push(`/companies/${result.companySlug}` as Route);
      }
      return result;
    },
    idleCompanyCreationActionState,
  );
  const invalid = state.status === "error" && state.code === "invalid";
  const invalidName = invalid && !isValidRoleCompanyName(name);
  const invalidDomain =
    invalid && !isValidOptionalRoleCompanyPrimaryDomain(domain);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) setOpen(next);
      }}
    >
      <DialogTrigger render={<Button />}>
        <PlusIcon />
        {t("trigger")}
      </DialogTrigger>
      <DialogContent closeLabel={common("close")}>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <form
          action={submit}
          onChange={() => {
            if (!pending) setIdempotencyKey(crypto.randomUUID());
          }}
        >
          <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
          <input
            type="hidden"
            name="trainingUse"
            value={trainingAllowed ? "allowed" : "denied"}
          />
          <fieldset disabled={pending} className="flex min-w-0 flex-col gap-4">
            <Field>
              <FieldLabel htmlFor={`${id}-name`}>{t("name")}</FieldLabel>
              <Input
                id={`${id}-name`}
                name="name"
                aria-invalid={invalidName}
                aria-describedby={invalidName ? `${id}-error` : undefined}
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                maxLength={200}
                autoComplete="organization"
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-domain`}>{t("domain")}</FieldLabel>
              <Input
                id={`${id}-domain`}
                name="primaryDomain"
                value={domain}
                onChange={(event) => setDomain(event.target.value)}
                maxLength={253}
                placeholder={t("domainPlaceholder")}
                autoCapitalize="none"
                autoCorrect="off"
                aria-invalid={invalidDomain}
                aria-describedby={
                  invalidDomain
                    ? `${id}-domain-help ${id}-error`
                    : `${id}-domain-help`
                }
              />
              <FieldDescription id={`${id}-domain-help`}>
                {t("domainHelp")}
              </FieldDescription>
            </Field>
            <Field orientation="horizontal">
              <Checkbox
                id={`${id}-training`}
                checked={trainingAllowed}
                onCheckedChange={(value) => {
                  setTrainingAllowed(value === true);
                  setIdempotencyKey(crypto.randomUUID());
                }}
                aria-describedby={`${id}-training-help`}
              />
              <div>
                <FieldLabel htmlFor={`${id}-training`}>
                  {company("trainingUse.label")}
                </FieldLabel>
                <FieldDescription id={`${id}-training-help`}>
                  {company("trainingUse.description")}
                </FieldDescription>
              </div>
            </Field>
            {state.status === "error" ? (
              <Alert variant="destructive" id={`${id}-error`}>
                <AlertDescription>{t(`errors.${state.code}`)}</AlertDescription>
              </Alert>
            ) : null}
            <DialogFooter>
              <DialogClose render={<Button variant="outline" type="button" />}>
                {common("cancel")}
              </DialogClose>
              <Button type="submit" disabled={pending}>
                {pending ? t("pending") : t("submit")}
              </Button>
            </DialogFooter>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}
