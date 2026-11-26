"use client";

import { useId, useState, type FormEvent } from "react";

import { PlusIcon, SaveIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";

import { useAutonomousSourcingLearningEdits } from "./autonomous-sourcing-learning-edits";

/**
 * The text of one learning: a new one, or a line being changed. It holds the
 * draft, so a save that is refused (the list changed meanwhile) leaves what the
 * Member typed where it was. `onSubmit` is handed the draft and a callback to call
 * when the list stores it, which clears an added line and closes an edited one.
 */
export function AutonomousSourcingLearningLineForm({
  atLimit = false,
  count = 0,
  initialText = "",
  limit,
  lineNumber,
  maxLength,
  mode,
  onCancel,
  onSubmit,
}: Readonly<{
  /** True when no more lines can be added; only an added line can be refused for it. */
  atLimit?: boolean;
  /** How many lines the list holds now; shown beside the add button. */
  count?: number;
  initialText?: string;
  limit: number;
  /** The number the line has or will have, from one. */
  lineNumber: number;
  maxLength: number;
  mode: "add" | "edit";
  onCancel?: () => void;
  onSubmit: (text: string, onStored: () => void) => void;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.role.learnings");
  const common = useTranslations("Product.Common");
  const { failed, pending, statusId } = useAutonomousSourcingLearningEdits();
  const fieldId = useId();
  const fullId = `${fieldId}-full`;
  const [text, setText] = useState(initialText);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(text, () => {
      if (mode === "add") setText("");
    });
  }

  const isAdd = mode === "add";
  const describedBy = [
    failed ? statusId : null,
    isAdd && atLimit ? fullId : null,
  ]
    .filter((id) => id !== null)
    .join(" ");

  return (
    <form className="flex flex-col gap-3" noValidate onSubmit={handleSubmit}>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor={`${fieldId}-text`}>
            {isAdd ? t("add.label") : t("edit.textLabel", { line: lineNumber })}
          </FieldLabel>
          <Textarea
            aria-describedby={describedBy === "" ? undefined : describedBy}
            aria-invalid={failed ? true : undefined}
            id={`${fieldId}-text`}
            maxLength={maxLength}
            name="text"
            onChange={(event) => setText(event.target.value)}
            rows={2}
            typography="reading"
            value={text}
          />
          {isAdd ? (
            <FieldDescription>
              {t("add.hint", { max: maxLength })}
            </FieldDescription>
          ) : null}
        </Field>
      </FieldGroup>
      {isAdd && atLimit ? (
        <p className="type-body text-muted-foreground" id={fullId}>
          {t("add.full", { limit })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          aria-label={
            isAdd ? undefined : t("edit.saveLabel", { line: lineNumber })
          }
          disabled={pending || (isAdd && atLimit)}
          type="submit"
        >
          {isAdd ? (
            <PlusIcon data-icon="inline-start" aria-hidden="true" />
          ) : (
            <SaveIcon data-icon="inline-start" aria-hidden="true" />
          )}
          {isAdd ? t("add.submit") : t("edit.save")}
        </Button>
        {onCancel === undefined ? null : (
          <Button
            disabled={pending}
            onClick={onCancel}
            type="button"
            variant="outline"
          >
            {common("cancel")}
          </Button>
        )}
        {isAdd ? (
          <span className="type-caption text-muted-foreground">
            {t("count", { count, limit })}
          </span>
        ) : null}
      </div>
    </form>
  );
}
