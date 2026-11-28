import { useFormatter, useTranslations } from "next-intl";

import { sampleAccount } from "@/features/v2/sample-data/shared";
import { cn } from "@/lib/utils";

import { threadDay } from "./email-thread-time";
import type { EmailThreadMessage } from "./schema";

const bubbleClasses = {
  us: "border-v2-border bg-v2-subtle",
  candidate: "border-v2-input bg-v2-surface",
  ai: "border-v2-border bg-v2-accent-tint",
} as const satisfies Record<EmailThreadMessage["sender"], string>;

export function EmailThreadMessageItem({
  asOf,
  candidateName,
  message,
}: Readonly<{
  asOf: number;
  candidateName: string;
  message: EmailThreadMessage;
}>) {
  const t = useTranslations("V2.Chat.parts.emailThread");
  const format = useFormatter();
  const sentAt = new Date(message.sentAt);
  const date = t("date", {
    day: format.dateTime(sentAt, { day: "numeric" }),
    month: format.dateTime(sentAt, { month: "short" }),
  });
  const at = t("meta.at", {
    day: threadDay(message.sentAt, asOf),
    time: format.dateTime(sentAt, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
    date,
  });
  const name = {
    us: sampleAccount.name,
    candidate: candidateName,
    ai: t("sender.ai"),
  }[message.sender];
  const meta = {
    us:
      message.sender === "us"
        ? t("meta.outbound", {
            step: message.step,
            source: message.source,
            date,
          })
        : "",
    candidate: at,
    ai: t("meta.ai", { at }),
  }[message.sender];

  return (
    <li
      className={cn(
        "flex min-w-0 flex-col gap-1.5 rounded-xl border p-3",
        bubbleClasses[message.sender],
      )}
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <p className="type-v2-small font-semibold text-v2-foreground">{name}</p>
        <p className="type-v2-small text-v2-muted-foreground">{meta}</p>
      </div>
      <p className="type-v2-body wrap-break-word whitespace-pre-wrap text-v2-foreground">
        {message.body}
      </p>
    </li>
  );
}
