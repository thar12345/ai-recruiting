"use client";

import { SaveIcon } from "lucide-react";
import {
  startTransition,
  useActionState,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { AutonomousSourcingActivityView } from "@/features/autonomous-sourcing/autonomous-sourcing-activity-state";
import {
  idleAutonomousSourcingCapActionState,
  type AutonomousSourcingCapActionState,
} from "@/features/autonomous-sourcing/autonomous-sourcing-cap-action-state";
import { setAutonomousSourcingMonthlyCapAction } from "@/features/autonomous-sourcing/autonomous-sourcing-cap-actions";
import {
  autonomousSourcingMonthlyCapBoundsUsd,
  parseAutonomousSourcingMonthlyCapUsd,
} from "@provena/domain";
import { cn } from "@/lib/utils";

type Validation = "empty" | "not_whole" | "out_of_range";

/**
 * The Role's monthly cap. The Member types whole dollars, or uses the default; the
 * database pauses the Role when the cap is below this month's spend and clears that
 * pause when it is raised, and this form says which of the two happened. Each save
 * posts the lock version the page was drawn from, so a cap that changed meanwhile is
 * refused and the page shows the current one. An answer that never arrived keeps its
 * idempotency key, so pressing Save again repeats the same request. The form is disabled,
 * with its reason, for a Role that was never switched on, which has no row to hold a cap.
 */
export function AutonomousSourcingCapForm({
  cap,
  resetsAt,
  roleId,
}: Readonly<{
  cap: AutonomousSourcingActivityView["cap"];
  resetsAt: string;
  roleId: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.cap");
  const format = useFormatter();
  const [state, submit, pending] = useActionState<
    AutonomousSourcingCapActionState,
    FormData
  >(
    setAutonomousSourcingMonthlyCapAction,
    idleAutonomousSourcingCapActionState,
  );
  const [edited, setEdited] = useState<string | null>(null);
  const [validation, setValidation] = useState<Validation | null>(null);
  const lastIntent = useRef<Readonly<{ intent: string; key: string }> | null>(
    null,
  );
  const fieldId = useId();
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const reasonId = `${fieldId}-reason`;
  const statusId = `${fieldId}-status`;
  const disabled = !cap.hasSettings;
  const value = edited ?? String(cap.effectiveCapUsd);
  const bounds = {
    max: autonomousSourcingMonthlyCapBoundsUsd.max,
    min: autonomousSourcingMonthlyCapBoundsUsd.min,
  };

  function post(monthlyCapUsd: string) {
    // One key for one intent: pressing the same save again after an answer that never
    // arrived repeats the request, and anything else is a new request.
    const intent = `${monthlyCapUsd}:${cap.lockVersion}`;
    const repeat =
      state.status === "error" &&
      state.code === "unavailable" &&
      lastIntent.current?.intent === intent;
    const idempotencyKey =
      repeat && lastIntent.current !== null
        ? lastIntent.current.key
        : crypto.randomUUID();
    lastIntent.current = { intent, key: idempotencyKey };
    const formData = new FormData();
    formData.set("roleId", roleId);
    formData.set("monthlyCapUsd", monthlyCapUsd);
    formData.set("expectedLockVersion", cap.lockVersion);
    formData.set("idempotencyKey", idempotencyKey);
    startTransition(() => {
      submit(formData);
      setEdited(null);
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseAutonomousSourcingMonthlyCapUsd(value);
    if (parsed.kind === "invalid") {
      setValidation(parsed.reason);
      return;
    }
    setValidation(null);
    post(parsed.kind === "default" ? "default" : String(parsed.usd));
  }

  const message =
    state.status === "error"
      ? t(`errors.${state.code}`)
      : state.status === "success"
        ? state.result === "paused"
          ? t("paused", {
              date: format.dateTime(new Date(resetsAt), {
                dateStyle: "long",
                timeZone: "UTC",
              }),
            })
          : state.result === "saved" && state.deferred
            ? t("savedDeferred")
            : t(state.result)
        : null;
  const describedBy = [
    hintId,
    validation === null ? null : errorId,
    disabled ? reasonId : null,
  ]
    .filter((id) => id !== null)
    .join(" ");

  return (
    <form
      aria-labelledby={`${fieldId}-heading`}
      className="flex flex-col gap-3"
      noValidate
      onSubmit={handleSubmit}
    >
      <div className="flex flex-col gap-1">
        <h3
          className="font-heading type-card-title font-semibold"
          id={`${fieldId}-heading`}
        >
          {t("heading")}
        </h3>
        <p className="type-body text-muted-foreground">{t("description")}</p>
        <p className="type-body">
          {cap.monthlyCapUsd === null
            ? t("currentDefault", { amount: cap.effectiveCapUsd })
            : t("currentOwn", { amount: cap.effectiveCapUsd })}
        </p>
      </div>
      <FieldGroup>
        <Field data-invalid={validation === null ? undefined : true}>
          <FieldLabel htmlFor={`${fieldId}-input`}>{t("label")}</FieldLabel>
          <Input
            aria-describedby={describedBy}
            aria-invalid={validation === null ? undefined : true}
            autoComplete="off"
            className="max-w-48"
            disabled={disabled || pending}
            id={`${fieldId}-input`}
            inputMode="numeric"
            name="monthlyCapUsd"
            onChange={(event) => {
              setEdited(event.target.value);
              setValidation(null);
            }}
            value={value}
          />
          <FieldDescription id={hintId}>{t("hint", bounds)}</FieldDescription>
          {validation === null ? null : (
            <p className="type-body text-destructive" id={errorId}>
              {t(`validation.${validation}`, bounds)}
            </p>
          )}
        </Field>
      </FieldGroup>
      {disabled ? (
        <p className="type-body text-muted-foreground" id={reasonId}>
          {t("notSwitchedOn")}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={disabled || pending} type="submit">
          <SaveIcon data-icon="inline-start" aria-hidden="true" />
          {pending ? t("saving") : t("save")}
        </Button>
        <Button
          disabled={disabled || pending || cap.monthlyCapUsd === null}
          onClick={() => post("default")}
          type="button"
          variant="outline"
        >
          {t("useDefault")}
        </Button>
      </div>
      <div id={statusId} role="status">
        {message === null ? null : (
          <p
            className={cn("type-body", {
              "text-destructive": state.status === "error",
              "text-muted-foreground": state.status !== "error",
            })}
          >
            {message}
          </p>
        )}
      </div>
    </form>
  );
}
