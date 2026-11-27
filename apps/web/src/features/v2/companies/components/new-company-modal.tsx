"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState, type FormEvent } from "react";

import { V2Modal } from "@/features/v2/kit/v2-modal";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2TextField } from "@/features/v2/kit/v2-text-field";

import type { SampleCompanyCard } from "../../sample-data/companies";
import { simulateSampleRequest } from "../../sample-data/simulate";
import {
  sampleCompanyCreationOutcome,
  type SampleCompanyCreationError,
  type SampleCompanyField,
} from "../new-company-form";

type FormError = Readonly<{
  code: SampleCompanyCreationError;
  fields: readonly SampleCompanyField[];
}>;

const invalidFieldClassName = "aria-invalid:border-v2-error";

/**
 * The New company form. Nothing is sent anywhere: the outcome is decided in the
 * browser, and a created company only reaches the screen's own state.
 */
export function NewCompanyModal({
  existingCards,
  onCreated,
  onOpenChange,
  open,
}: Readonly<{
  existingCards: readonly SampleCompanyCard[];
  onCreated: (card: SampleCompanyCard) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}>) {
  const t = useTranslations("Product.Companies.create");
  const common = useTranslations("Product.Common");
  const id = useId();
  const formId = `${id}-form`;
  const alertId = `${id}-alert`;
  const nameRef = useRef<HTMLInputElement>(null);
  const domainRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<FormError | null>(null);

  function reset() {
    setName("");
    setDomain("");
    setError(null);
  }

  function handleOpenChange(next: boolean) {
    if (pending) return;
    if (!next) reset();
    onOpenChange(next);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const outcome = sampleCompanyCreationOutcome(
      { name, domain },
      existingCards,
    );

    if (!outcome.ok && outcome.code === "invalid") {
      setError({ code: outcome.code, fields: outcome.fields });
      const first = outcome.fields[0];
      (first === "domain" ? domainRef : nameRef).current?.focus();
      return;
    }

    setError(null);
    setPending(true);
    try {
      const settled = await simulateSampleRequest(outcome, {
        fail: !outcome.ok,
      });
      if (settled.ok) {
        reset();
        onCreated(settled.card);
        onOpenChange(false);
      }
    } catch {
      if (!outcome.ok) setError({ code: outcome.code, fields: outcome.fields });
    } finally {
      setPending(false);
    }
  }

  const nameInvalid = error?.fields.includes("name") === true;
  const domainInvalid = error?.fields.includes("domain") === true;

  return (
    <V2Modal
      open={open}
      onOpenChange={handleOpenChange}
      size="narrow"
      title={t("title")}
      description={t("description")}
      closeLabel={common("close")}
      footer={
        <>
          <V2PillButton
            type="button"
            variant="secondary"
            disabled={pending}
            focusableWhenDisabled
            onClick={() => handleOpenChange(false)}
          >
            {common("cancel")}
          </V2PillButton>
          <V2PillButton
            type="submit"
            form={formId}
            disabled={pending}
            focusableWhenDisabled
          >
            {pending ? t("pending") : t("submit")}
          </V2PillButton>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
        className="flex flex-col gap-4"
      >
        <V2TextField
          ref={nameRef}
          id={`${id}-name`}
          label={t("name")}
          name="name"
          value={name}
          readOnly={pending}
          autoComplete="organization"
          aria-invalid={nameInvalid ? true : undefined}
          aria-describedby={nameInvalid ? alertId : undefined}
          className={invalidFieldClassName}
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
        />
        <V2TextField
          ref={domainRef}
          id={`${id}-domain`}
          label={t("domain")}
          hint={t("domainHelp")}
          name="domain"
          value={domain}
          readOnly={pending}
          placeholder={t("domainPlaceholder")}
          autoCapitalize="none"
          autoCorrect="off"
          aria-invalid={domainInvalid ? true : undefined}
          aria-describedby={
            domainInvalid ? `${id}-domain-hint ${alertId}` : `${id}-domain-hint`
          }
          className={invalidFieldClassName}
          onChange={(event) => {
            setDomain(event.target.value);
            setError(null);
          }}
        />
        {error === null ? null : (
          <p id={alertId} role="alert" className="text-v2-error">
            {t(`errors.${error.code}`)}
          </p>
        )}
      </form>
    </V2Modal>
  );
}
