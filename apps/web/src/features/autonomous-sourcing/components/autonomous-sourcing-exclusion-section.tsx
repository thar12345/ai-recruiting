"use client";

import { useId, useRef, type FormEvent } from "react";

import { BanIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  AutonomousSourcingExclusionSectionView,
  AutonomousSourcingExclusionView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-exclusions-state";

import { useAutonomousSourcingCompanyEdits } from "./autonomous-sourcing-company-edits";

/** The most a reason can hold; the database refuses more. */
const maximumNoteLength = 500;

function Source({
  exclusion,
}: Readonly<{ exclusion: AutonomousSourcingExclusionView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const format = useFormatter();
  if (exclusion.kind !== "member_added") {
    return t(`exclusions.section.source.${exclusion.kind}`);
  }
  return t("exclusions.section.source.member_added", {
    date: format.dateTime(new Date(exclusion.createdAt), {
      dateStyle: "medium",
      timeZone: "UTC",
    }),
    name: exclusion.createdByName ?? "",
  });
}

function Row({
  exclusion,
}: Readonly<{ exclusion: AutonomousSourcingExclusionView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const { lift, pending } = useAutonomousSourcingCompanyEdits();
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium break-words">{exclusion.displayName}</span>
        {exclusion.domain === null ? null : (
          <span className="break-all text-muted-foreground">
            {exclusion.domain}
          </span>
        )}
        <span className="text-muted-foreground">
          <Source exclusion={exclusion} />
        </span>
        {exclusion.note === null ? null : (
          <span className="break-words text-muted-foreground">
            {t("exclusions.note", { note: exclusion.note })}
          </span>
        )}
      </div>
      {exclusion.liftable ? (
        <Button
          aria-label={t("exclusions.section.liftLabel", {
            company: exclusion.displayName,
          })}
          disabled={pending}
          onClick={() => lift(exclusion)}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("exclusions.section.lift")}
        </Button>
      ) : (
        <span className="text-muted-foreground">
          {t("exclusions.section.always")}
        </span>
      )}
    </li>
  );
}

function NamedForm() {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const { excludeNamed, invalidField, pending, statusId } =
    useAutonomousSourcingCompanyEdits();
  const formRef = useRef<HTMLFormElement>(null);
  const fieldId = useId();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    excludeNamed(
      {
        displayName: String(data.get("displayName") ?? ""),
        note: String(data.get("note") ?? ""),
        website: String(data.get("website") ?? ""),
      },
      () => formRef.current?.reset(),
    );
  }

  return (
    <form
      aria-labelledby={`${fieldId}-title`}
      className="flex flex-col gap-4"
      noValidate
      onSubmit={handleSubmit}
      ref={formRef}
    >
      <h3 className="type-section-title" id={`${fieldId}-title`}>
        {t("exclusions.form.title")}
      </h3>
      <FieldGroup>
        <Field data-invalid={invalidField === "displayName"}>
          <FieldLabel htmlFor={`${fieldId}-name`}>
            {t("exclusions.form.name")}
          </FieldLabel>
          <Input
            aria-describedby={
              invalidField === "displayName" ? statusId : undefined
            }
            aria-invalid={invalidField === "displayName"}
            autoComplete="off"
            id={`${fieldId}-name`}
            maxLength={300}
            name="displayName"
          />
        </Field>
        <Field data-invalid={invalidField === "website"}>
          <FieldLabel htmlFor={`${fieldId}-website`}>
            {t("exclusions.form.website")}
          </FieldLabel>
          <Input
            aria-describedby={invalidField === "website" ? statusId : undefined}
            aria-invalid={invalidField === "website"}
            autoComplete="off"
            id={`${fieldId}-website`}
            inputMode="url"
            name="website"
            placeholder={t("exclusions.form.websitePlaceholder")}
          />
          <FieldDescription>
            {t("exclusions.form.websiteHint")}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${fieldId}-note`}>
            {t("exclusions.form.reason")}
          </FieldLabel>
          <Textarea
            id={`${fieldId}-note`}
            maxLength={maximumNoteLength}
            name="note"
            rows={2}
          />
          <FieldDescription>{t("exclusions.form.reasonHint")}</FieldDescription>
        </Field>
      </FieldGroup>
      <div>
        <Button disabled={pending} type="submit">
          <BanIcon data-icon="inline-start" aria-hidden="true" />
          {t("exclusions.form.submit")}
        </Button>
      </div>
    </form>
  );
}

/**
 * The Role's exclusion list: the client company's own, which is always excluded,
 * and every company a Member excluded, each with the way to stop excluding it, and
 * a form to exclude a company by name. It is shown whether or not any company is
 * listed, so a Member can exclude a partner before the first cycle runs.
 */
export function AutonomousSourcingExclusionSection({
  view,
}: Readonly<{ view: AutonomousSourcingExclusionSectionView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.companies");
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="type-section-title" id={headingId}>
          {t("exclusions.section.title")}
        </h2>
        <p className="type-body text-muted-foreground">
          {t("exclusions.section.description")}
        </p>
      </div>
      {view.exclusions.length === 0 ? (
        <p className="type-body text-muted-foreground">
          {t("exclusions.section.none")}
        </p>
      ) : (
        <ul
          aria-label={t("exclusions.section.listLabel")}
          className="divide-y rounded-lg border bg-card px-4"
        >
          {view.exclusions.map((exclusion) => (
            <Row exclusion={exclusion} key={exclusion.exclusionId} />
          ))}
        </ul>
      )}
      {view.truncated ? (
        <p className="type-body text-muted-foreground">
          {t("exclusions.section.truncated", { count: view.exclusions.length })}
        </p>
      ) : null}
      <NamedForm />
    </section>
  );
}
