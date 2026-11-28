"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { v2PillVariants } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { useResultFocus } from "../use-result-focus";
import { InlineFormField } from "./inline-form-field";
import {
  firstInvalidKey,
  submittedInlineFormValues,
  validateInlineForm,
  type InlineFormErrors,
  type InlineFormValues,
} from "./inline-form-validation";
import type { InlineFormData } from "./schema";

export function InlineFormPart({
  actions,
  data,
}: V2ChatPartProps<InlineFormData>) {
  const t = useTranslations("V2.Chat.parts.inlineForm");
  const formId = useId();
  const headingId = `${formId}-heading`;
  const state = actions.confirmationState(data.proposalId);
  const noteRef = useResultFocus(state.status);
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [values, setValues] = useState<InlineFormValues>(() =>
    Object.fromEntries(
      data.fields.map((field) => [field.key, field.value ?? ""]),
    ),
  );
  const [errors, setErrors] = useState<InlineFormErrors | null>(null);
  const [submitted, setSubmitted] = useState<InlineFormValues | null>(null);

  const toastMessage =
    submitted === null
      ? null
      : data.intent === "draftRole"
        ? t("toast.draftRole", {
            title: submitted.roleTitle ?? "",
            company: submitted.company ?? "",
          })
        : t("toast.company", { name: submitted.name ?? "" });
  const previousStatus = useRef(state.status);
  const { showToast } = actions;

  useEffect(() => {
    const before = previousStatus.current;
    previousStatus.current = state.status;
    if (before === "running" && state.status === "done" && toastMessage) {
      showToast(toastMessage);
    }
  }, [state.status, toastMessage, showToast]);

  function errorText(key: string, label: string): string | undefined {
    const error = errors?.[key];

    if (error === undefined) return undefined;

    return t(`errors.${error}`, { field: label.toLowerCase() });
  }

  function change(key: string, value: string) {
    const next = { ...values, [key]: value };

    setValues(next);
    if (errors !== null) setErrors(validateInlineForm(data, next));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.status !== "pending" && state.status !== "failed") return;

    const found = validateInlineForm(data, values);
    const invalid = firstInvalidKey(data, found);

    setErrors(found);
    if (invalid !== null) {
      inputRefs.current[invalid]?.focus();
      return;
    }

    setSubmitted(submittedInlineFormValues(data, values));
    actions.confirm(data.proposalId);
  }

  const running = state.status === "running";

  return (
    <V2ChatCard className="@container bg-v2-subtle">
      <div className="flex flex-col gap-0.5">
        <p className="type-v2-label font-semibold text-v2-muted-foreground">
          {t("label")}
        </p>
        <V2ChatCardHeading id={headingId}>{data.title}</V2ChatCardHeading>
      </div>
      {state.status === "done" ? (
        <p
          ref={noteRef}
          tabIndex={-1}
          role="status"
          className="rounded-lg bg-v2-accent-tint px-3 py-2.5 type-v2-body text-v2-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
        >
          {submitted === null
            ? state.summary
            : data.intent === "draftRole"
              ? t("submitted.draftRole", {
                  title: submitted.roleTitle ?? "",
                  company: submitted.company ?? "",
                })
              : t("submitted.company", { name: submitted.name ?? "" })}
        </p>
      ) : null}
      {state.status === "cancelled" ? (
        <p
          ref={noteRef}
          tabIndex={-1}
          role="status"
          className="rounded-sm type-v2-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
        >
          {t("cancelled")}
        </p>
      ) : null}
      {state.status === "pending" ||
      state.status === "running" ||
      state.status === "failed" ? (
        <>
          {state.status === "failed" ? (
            <p
              ref={noteRef}
              tabIndex={-1}
              role="status"
              className="rounded-sm type-v2-body text-v2-error focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
            >
              <span className="font-semibold">{t("failed")}</span>{" "}
              {state.reason}
            </p>
          ) : null}
          <form
            aria-labelledby={headingId}
            noValidate
            onSubmit={submit}
            className="flex flex-col items-start gap-3"
          >
            <div className="grid w-full grid-cols-1 gap-3 @lg:grid-cols-2 @2xl:grid-cols-3 @4xl:grid-cols-4">
              {data.fields.map((field) => (
                <InlineFormField
                  key={field.key}
                  id={`${formId}-${field.key}`}
                  inputRef={(element) => {
                    inputRefs.current[field.key] = element;
                  }}
                  label={field.label}
                  required={field.required}
                  requiredMark={t("requiredMark")}
                  placeholder={field.placeholder}
                  value={values[field.key] ?? ""}
                  readOnly={running}
                  error={errorText(field.key, field.label)}
                  onChange={(value) => change(field.key, value)}
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                aria-disabled={running ? true : undefined}
                className={`${v2PillVariants({ size: "compact" })} aria-disabled:cursor-progress aria-disabled:opacity-75`}
              >
                {data.submitLabel}
              </button>
              {running ? (
                <span
                  role="status"
                  className="type-v2-small text-v2-muted-foreground"
                >
                  {t("running")}
                </span>
              ) : null}
            </div>
          </form>
        </>
      ) : null}
    </V2ChatCard>
  );
}
