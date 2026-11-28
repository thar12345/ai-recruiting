import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import type { JobProgressData } from "./schema";

function stepTone(status: JobProgressData["steps"][number]["status"]) {
  return status === "done" ? "positive" : "outline";
}

export function JobProgressPart({ data }: V2ChatPartProps<JobProgressData>) {
  const t = useTranslations("V2.Chat.parts.jobProgress");

  return (
    <V2ChatCard>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <V2ChatCardHeading>{data.title}</V2ChatCardHeading>
        <V2Tag tone={data.status === "completed" ? "positive" : "neutral"}>
          {t(`status.${data.status}`)}
        </V2Tag>
      </div>
      <ol aria-label={t("label")} className="flex flex-col gap-2">
        {data.steps.map((step, index) => (
          <li key={`${index}-${step.label}`} className="flex flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="type-v2-body">{step.label}</span>
              <V2Tag tone={stepTone(step.status)}>
                {t(`stepStatus.${step.status}`)}
              </V2Tag>
            </div>
            {step.note === undefined ? null : (
              <span className="type-v2-small text-v2-muted-foreground">
                {step.note}
              </span>
            )}
          </li>
        ))}
      </ol>
    </V2ChatCard>
  );
}
