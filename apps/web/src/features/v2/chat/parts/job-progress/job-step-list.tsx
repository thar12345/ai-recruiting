import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import type { JobProgressData } from "./schema";

function StepIcon({
  status,
}: Readonly<{ status: JobProgressData["steps"][number]["status"] }>) {
  if (status === "done") {
    return (
      <CircleCheckIcon className="size-5 fill-v2-accent text-v2-accent-foreground" />
    );
  }
  if (status === "failed") {
    return <CircleAlertIcon className="size-5 fill-v2-error text-v2-surface" />;
  }

  return (
    <span
      data-status={status}
      className="flex size-4 items-center justify-center rounded-full border-2 border-v2-input data-[status=inProgress]:border-v2-accent"
    >
      {status === "inProgress" ? (
        <span className="size-1.5 rounded-full bg-v2-accent" />
      ) : null}
    </span>
  );
}

/**
 * The steps of one job. State is carried by the icon's shape, the label's
 * weight and a word, never by colour alone.
 */
export function JobStepList({
  steps,
}: Readonly<{ steps: JobProgressData["steps"] }>) {
  const t = useTranslations("V2.Chat.parts.jobProgress");

  return (
    <ol aria-label={t("stepsLabel")} className="flex flex-col gap-2.5">
      {steps.map((step, index) => {
        const showsStatusWord =
          step.note === undefined &&
          (step.status === "inProgress" || step.status === "failed");
        const visibleText = showsStatusWord
          ? t(`step.${step.status}`)
          : step.note;

        return (
          <li
            key={`${index}-${step.label}`}
            data-status={step.status}
            className="group flex items-start gap-2.5"
          >
            <span
              aria-hidden="true"
              className="flex size-5 shrink-0 items-center justify-center"
            >
              <StepIcon status={step.status} />
            </span>
            <div className="flex min-w-0 flex-wrap gap-x-2">
              <span className="type-v2-body break-words text-v2-foreground group-data-[status=inProgress]:font-semibold group-data-[status=pending]:text-v2-muted-foreground">
                {step.label}
              </span>
              {showsStatusWord ? null : (
                <span className="sr-only">{t(`step.${step.status}`)}</span>
              )}
              {visibleText === undefined ? null : (
                <span className="type-v2-small break-words text-v2-muted-foreground group-data-[status=failed]:text-v2-error">
                  {visibleText}
                </span>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
