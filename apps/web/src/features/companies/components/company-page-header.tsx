"use client";

import { companyLogoMaximumBytes } from "@provena/domain";
import { CircleAlertIcon, LoaderCircleIcon, UploadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState, useRef, useState, type ReactNode } from "react";

import { PageHeader } from "@/components/product/page-header";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CompanyAvatar } from "@/features/companies/components/company-avatar";
import {
  idleCompanyLogoActionState,
  type CompanyLogoActionState,
  type CompanyLogoErrorCode,
} from "@/features/companies/company-logo-action-state";
import { uploadCompanyLogoAction } from "@/features/companies/company-logo-actions";

const acceptedLogoTypes = "image/png,image/jpeg,image/webp";

const errorKeys = {
  "company-inactive": "errors.companyInactive",
  conflict: "errors.conflict",
  forbidden: "errors.forbidden",
  invalid: "errors.invalid",
  "not-found": "errors.notFound",
  "too-large": "errors.tooLarge",
  unavailable: "errors.unavailable",
  unsupported: "errors.unsupported",
} as const satisfies Record<CompanyLogoErrorCode, string>;

export type CompanyPageHeaderProps = Readonly<{
  companyId: string;
  companySlug: string;
  logoVersion: string | null;
  name: string;
  primaryDomain: string | null;
  title: ReactNode;
}>;

/**
 * The Company page header. Its avatar is the control that uploads a logo,
 * adding one where none was found or replacing the current one; it works by
 * click, tap or keyboard, since hover only reveals the hint.
 */
export function CompanyPageHeader({
  companyId,
  companySlug,
  logoVersion,
  name,
  primaryDomain,
  title,
}: CompanyPageHeaderProps) {
  const t = useTranslations("Product.Company.logo");
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [tooLarge, setTooLarge] = useState(false);
  // One key per upload attempt: a double submission of the same file replays,
  // and every settled attempt starts a fresh key for the next file.
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [state, submit, pending] = useActionState(
    async (
      previous: CompanyLogoActionState,
      formData: FormData,
    ): Promise<CompanyLogoActionState> => {
      const result = await uploadCompanyLogoAction(previous, formData);
      setIdempotencyKey(crypto.randomUUID());
      return result;
    },
    idleCompanyLogoActionState,
  );

  const label =
    logoVersion === null
      ? t("upload", { company: name })
      : t("replace", { company: name });
  const errorCode: CompanyLogoErrorCode | null = tooLarge
    ? "too-large"
    : state.status === "error"
      ? state.code
      : null;

  function chooseFile(): void {
    if (!pending) fileRef.current?.click();
  }

  function fileChosen(): void {
    const input = fileRef.current;
    const file = input?.files?.[0];
    if (input === null || file === undefined) return;
    if (file.size > companyLogoMaximumBytes) {
      setTooLarge(true);
      input.value = "";
      return;
    }
    setTooLarge(false);
    formRef.current?.requestSubmit();
    // The form data is captured on submit; clearing lets the same file be
    // chosen again after a refusal.
    input.value = "";
  }

  const leading = (
    <form ref={formRef} action={submit} className="contents">
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="companySlug" value={companySlug} />
      <input
        type="hidden"
        name="expectedLockVersion"
        value={logoVersion ?? ""}
      />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <input
        ref={fileRef}
        type="file"
        name="logoFile"
        accept={acceptedLogoTypes}
        aria-hidden="true"
        tabIndex={-1}
        className="sr-only"
        onChange={fileChosen}
      />
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={label}
              aria-busy={pending}
              disabled={pending}
              onClick={chooseFile}
              className="group/logo relative shrink-0 rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-progress"
            />
          }
        >
          <CompanyAvatar
            companyId={companyId}
            logoVersion={logoVersion}
            name={name}
            primaryDomain={primaryDomain}
          />
          <span
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center rounded-full bg-foreground/60 text-background opacity-0 transition-opacity group-hover/logo:opacity-100 group-focus-visible/logo:opacity-100 group-disabled/logo:opacity-100 motion-reduce:transition-none"
          >
            {pending ? (
              <LoaderCircleIcon className="size-4 motion-safe:animate-spin" />
            ) : (
              <UploadIcon className="size-4" />
            )}
          </span>
        </TooltipTrigger>
        <TooltipContent
          side="bottom"
          align="start"
          className="max-w-[min(20rem,calc(100vw-2rem))] flex-col items-start gap-0.5"
        >
          <span>{label}</span>
          <span className="text-background/80">{t("hint")}</span>
        </TooltipContent>
      </Tooltip>
    </form>
  );

  const status = (
    <span aria-live="polite" className="flex items-center gap-1.5">
      {pending ? t("uploading") : null}
      {!pending && errorCode !== null ? (
        <span className="flex items-center gap-1.5 text-destructive">
          <CircleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
          {t(errorKeys[errorCode])}
        </span>
      ) : null}
      {!pending && errorCode === null && state.status === "success"
        ? t("uploaded")
        : null}
    </span>
  );

  return <PageHeader leading={leading} title={title} description={status} />;
}
