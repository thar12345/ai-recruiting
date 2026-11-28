import { useFormatter, useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import type { EmailThreadData } from "./schema";

export function EmailThreadPart({ data }: V2ChatPartProps<EmailThreadData>) {
  const t = useTranslations("V2.Chat.parts.emailThread");
  const format = useFormatter();

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <V2ChatCardHeading>{data.candidateName}</V2ChatCardHeading>
        <V2Tag tone={data.label === "interested" ? "positive" : "neutral"}>
          {t(`labels.${data.label}`)}
        </V2Tag>
      </div>
      <ol className="flex flex-col gap-3">
        {data.messages.map((message, index) => (
          <li
            key={`${index}-${message.sentAt}`}
            className="flex flex-col gap-1 border-t border-v2-border pt-3 first:border-t-0 first:pt-0"
          >
            <p className="type-v2-small text-v2-muted-foreground">
              {t("sender", {
                sender: t(`senders.${message.sender}`),
                sentAt: format.dateTime(
                  new Date(message.sentAt),
                  "dayMonthTime",
                ),
              })}
            </p>
            <p className="type-v2-body whitespace-pre-line">{message.body}</p>
          </li>
        ))}
      </ol>
    </V2ChatCard>
  );
}
