import { useFormatter, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import {
  jobProgressFooterItems,
  type JobProgressFooterItem,
} from "./job-progress-format";
import { JobStepList } from "./job-step-list";
import type { JobProgressData } from "./schema";
import { useJobProgressPolling } from "./use-job-progress-polling";

/** The kit has no error tag, so the failed pill tints the outline tone with the error token. */
const failedTagClassName = "border-transparent bg-v2-error/10 text-v2-error";

const statusTones = {
  running: "warning",
  completed: "positive",
  failed: "outline",
} as const;

export function JobProgressPart({ data }: V2ChatPartProps<JobProgressData>) {
  const t = useTranslations("V2.Chat.parts.jobProgress");
  const format = useFormatter();
  const id = useId();
  const labelId = `${id}-label`;
  const titleId = `${id}-title`;
  const frame = useJobProgressPolling(data);
  const statusText = t(`status.${frame.status}`);

  const time = (at: number) =>
    format.dateTime(at, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  const money = (cents: number) => format.number(cents / 100, "usd");

  function footerText(item: JobProgressFooterItem): string {
    switch (item.kind) {
      case "started":
        return t("footer.started", { minutes: item.minutes });
      case "spentSoFar":
        return t("footer.spentSoFar", { amount: money(item.cents) });
      case "finishedAt":
        return t("footer.finishedAt", { time: time(item.at) });
      case "finishedJustNow":
        return t("footer.finishedJustNow");
      case "next":
        return t("footer.next", {
          job: data.job,
          day: item.day,
          date: format.dateTime(item.at, "shortDate"),
          time: time(item.at),
        });
      case "spent":
        return t("footer.spent", { amount: money(item.cents) });
    }
  }

  let footer: ReactNode;

  if (frame.status === "failed") {
    footer = (
      <p className="type-v2-small text-v2-muted-foreground">
        {frame.reason}{" "}
        {frame.chargedCents > 0
          ? t("footer.charged", { amount: money(frame.chargedCents) })
          : t("footer.nothingCharged")}
      </p>
    );
  } else {
    footer = (
      <p className="flex flex-wrap gap-x-2 type-v2-small text-v2-muted-foreground">
        {jobProgressFooterItems(frame, data.job).flatMap((item, index) => [
          index === 0 ? null : (
            <span key={`separator-${index}`} aria-hidden="true">
              {t("footer.separator")}
            </span>
          ),
          <span key={item.kind}>{footerText(item)}</span>,
        ])}
      </p>
    );
  }

  return (
    <V2ChatCard
      role="group"
      aria-labelledby={`${labelId} ${titleId}`}
      className="relative"
    >
      <span id={labelId} className="sr-only">
        {t("label")}
      </span>
      <div className="flex items-start justify-between gap-3">
        <V2ChatCardHeading id={titleId} className="min-w-0 break-words">
          {data.title}
        </V2ChatCardHeading>
        <p role="status" aria-atomic="true" className="shrink-0">
          <span className="sr-only">
            {t("status.announcement", {
              title: data.title,
              status: statusText,
            })}
          </span>
          <span aria-hidden="true">
            <V2Tag
              tone={statusTones[frame.status]}
              className={frame.status === "failed" ? failedTagClassName : ""}
            >
              {statusText}
            </V2Tag>
          </span>
        </p>
      </div>
      <JobStepList steps={frame.steps} />
      {footer}
    </V2ChatCard>
  );
}
