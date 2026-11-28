import { MailIcon, PlusIcon } from "lucide-react";
import { useId } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

import {
  outreachVariables,
  type OutreachStep,
  type OutreachTemplateStatus,
} from "../../sample-data/outreach";
import { sampleAccount } from "../../sample-data/shared";
import { parseSegments } from "../template-segments";
import { VariableChip } from "./variable-chip";

function TemplateText({ text }: Readonly<{ text: string }>) {
  return (
    <>
      {parseSegments(text).map((segment, index) =>
        segment.kind === "text" ? (
          <span key={index}>{segment.text}</span>
        ) : (
          <VariableChip key={index} variable={segment.variable} />
        ),
      )}
    </>
  );
}

const fieldClassName =
  "rounded-[0.625rem] border border-v2-border px-3 py-2.5 break-words whitespace-pre-wrap";

/** One step of the sequence, read only, with its variables shown inline. */
export function StepEditor({
  mailbox,
  onPreview,
  status,
  step,
  stepNumber,
}: Readonly<{
  mailbox: string;
  onPreview: () => void;
  status: OutreachTemplateStatus;
  step: OutreachStep;
  stepNumber: number;
}>) {
  const t = useTranslations("V2.Outreach");
  const headingId = useId();

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3.5 rounded-[1rem] border border-v2-border bg-v2-surface p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2
            id={headingId}
            className="rounded-lg bg-v2-track px-3 py-1 type-v2-body font-semibold"
          >
            {t("editor.step", { step: stepNumber })}
          </h2>
          <span className="flex min-h-9 items-center gap-2 rounded-lg border border-v2-border px-3">
            <MailIcon aria-hidden="true" className="size-4" />
            {t("editor.channel")}
          </span>
        </div>
        <V2PillButton variant="secondary" size="compact" onClick={onPreview}>
          {t("editor.previewButton")}
        </V2PillButton>
      </div>
      <p className="flex min-h-10 flex-wrap items-center gap-x-2.5 rounded-[0.625rem] border border-v2-border px-3 py-1.5 break-words">
        <span className="text-v2-muted-foreground">{t("editor.sentFrom")}</span>
        <span className="min-w-0 break-all">
          {t("editor.sender", { name: sampleAccount.name, mailbox })}
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-1.5 rounded-[0.625rem] border border-v2-border px-3 py-2.5">
        <span
          id={`${headingId}-variables`}
          className="mr-1 type-v2-label tracking-table-heading text-v2-muted-foreground uppercase"
        >
          {t("editor.variablesLabel")}
        </span>
        <ul
          aria-labelledby={`${headingId}-variables`}
          className="flex flex-wrap gap-1.5"
        >
          {outreachVariables.map((variable) => (
            <li
              key={variable}
              className="flex items-center gap-1 rounded-full border border-v2-input px-2.5 py-0.5 type-v2-label font-medium"
            >
              <PlusIcon aria-hidden="true" className="size-3" />
              {t(`variables.${variable}`)}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col gap-1.5">
        <h3 className="type-v2-small font-semibold text-v2-muted-foreground">
          {t("editor.subject")}
        </h3>
        <p className={cn(fieldClassName, "leading-8")}>
          <TemplateText text={step.subject} />
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <h3 className="type-v2-small font-semibold text-v2-muted-foreground">
          {t("editor.body")}
        </h3>
        <div
          className={cn(
            fieldClassName,
            "flex flex-col gap-3 px-4 py-3.5 leading-8",
          )}
        >
          {step.body.map((paragraph, index) => (
            <p key={index} className="whitespace-pre-wrap">
              <TemplateText text={paragraph} />
            </p>
          ))}
        </div>
      </div>
      <p className="type-v2-small text-v2-muted-foreground">
        {status === "approved" ? t("editor.frozen") : t("editor.awaitingNote")}
      </p>
    </section>
  );
}
