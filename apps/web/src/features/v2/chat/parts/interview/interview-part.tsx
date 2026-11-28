"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { V2PillButton, v2PillVariants } from "../../../kit/v2-pill-button";
import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import { InterviewDateBlock } from "./interview-date-block";
import type { InterviewData } from "./schema";

export function InterviewPart({
  data,
  actions,
}: V2ChatPartProps<InterviewData>) {
  const t = useTranslations("V2.Chat.parts.interview");
  const format = useFormatter();
  const [requested, setRequested] = useState(false);
  const noteRef = useRef<HTMLParagraphElement>(null);
  const booked = data.status === "booked";

  useEffect(() => {
    if (requested) noteRef.current?.focus();
  }, [requested]);

  function requestReminder() {
    if (data.status !== "waiting" || actions.busy || requested) return;

    actions.openConfirmation(data.reminderProposalId);
    setRequested(true);
  }

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex items-start gap-3 sm:gap-4">
        <InterviewDateBlock
          {...(data.status === "booked"
            ? {
                booking: { startsAt: data.startsAt, timeZone: data.timeZone },
              }
            : {})}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <V2ChatCardHeading className="[overflow-wrap:anywhere]">
              {data.candidateName}
            </V2ChatCardHeading>
            <V2Tag tone={booked ? "positive" : "warning"}>
              {t(`status.${data.status}`)}
            </V2Tag>
          </div>
          <p className="type-v2-small [overflow-wrap:anywhere] text-v2-muted-foreground">
            {v2ChatRoleLabel(data.roleId)}
          </p>
          {data.status === "booked" ? (
            <>
              <p className="type-v2-body [overflow-wrap:anywhere]">
                {format.dateTimeRange(
                  new Date(data.startsAt),
                  new Date(data.endsAt),
                  {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                    hourCycle: "h23",
                    timeZone: data.timeZone,
                    timeZoneName: "short",
                  },
                )}
              </p>
              <p className="type-v2-small [overflow-wrap:anywhere] text-v2-muted-foreground">
                {t("withInterviewer", {
                  name: data.interviewer.name,
                  title: data.interviewer.title,
                })}
              </p>
            </>
          ) : (
            <>
              <p className="type-v2-body [overflow-wrap:anywhere]">
                {t("linkSent", {
                  date: format.dateTime(new Date(data.linkSentAt), "dayMonth"),
                })}
              </p>
              <p className="type-v2-small [overflow-wrap:anywhere] text-v2-muted-foreground">
                {data.note}
              </p>
            </>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={data.bookingUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("bookingLinkLabel", { name: data.candidateName })}
          className={v2PillVariants({ variant: "secondary", size: "compact" })}
        >
          {t("bookingLink")}
        </a>
        {data.status === "waiting" && !requested ? (
          <V2PillButton
            size="compact"
            focusableWhenDisabled
            disabled={actions.busy}
            className="data-[disabled]:cursor-progress data-[disabled]:opacity-75"
            onClick={requestReminder}
          >
            {t("sendReminder")}
          </V2PillButton>
        ) : null}
        {requested ? (
          <p
            ref={noteRef}
            tabIndex={-1}
            role="status"
            className="rounded-sm type-v2-small text-v2-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
          >
            {t("reminderRequested")}
          </p>
        ) : null}
      </div>
    </V2ChatCard>
  );
}
