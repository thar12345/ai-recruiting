"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent } from "react";

import { V2TextField } from "../../../kit/v2-text-field";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2PillVariants } from "../../../kit/v2-pill-button";
import type { InlineFormData } from "./schema";

export function InlineFormPart({
  actions,
  data,
}: V2ChatPartProps<InlineFormData>) {
  const t = useTranslations("V2.Chat.parts.inlineForm");
  const headingId = useId();
  const [values, setValues] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(
      data.fields.map((field) => [field.key, field.value ?? ""]),
    ),
  );

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actions.busy) return;
    actions.sendPrompt(
      data.fields
        .map((field) => `${field.label}: ${values[field.key] ?? ""}`)
        .join(", "),
    );
  }

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <V2ChatCardHeading id={headingId}>{data.title}</V2ChatCardHeading>
      <form
        aria-labelledby={headingId}
        onSubmit={submit}
        className="flex flex-col items-start gap-3"
      >
        {data.fields.map((field) => (
          <div key={field.key} className="w-full">
            <V2TextField
              label={field.label}
              required={field.required}
              placeholder={field.placeholder}
              value={values[field.key] ?? ""}
              onChange={(event) =>
                setValues({ ...values, [field.key]: event.target.value })
              }
            />
          </div>
        ))}
        <button
          type="submit"
          aria-disabled={actions.busy ? true : undefined}
          className={v2PillVariants({ size: "compact" })}
        >
          {data.submitLabel}
        </button>
      </form>
    </V2ChatCard>
  );
}
