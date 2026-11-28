import Link from "next/link";
import {
  CircleAlertIcon,
  InfoIcon,
  LockIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { v2PillVariants } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { V2ChatPromptButton } from "../chat-prompt-button";
import type { NoticeData } from "./schema";

const toneIcons = {
  error: CircleAlertIcon,
  warning: TriangleAlertIcon,
  info: InfoIcon,
  unavailable: LockIcon,
} as const satisfies Record<NoticeData["tone"], LucideIcon>;

const actionClassName = "ms-8 shrink-0 self-start sm:ms-0 sm:self-auto";

export function NoticePart({ actions, data }: V2ChatPartProps<NoticeData>) {
  const t = useTranslations("V2.Chat.parts.notice");
  const nav = useTranslations("V2.Shell.nav");
  const Icon = toneIcons[data.tone];
  const action = data.tone === "error" ? undefined : data.action;
  const textClassName =
    data.tone === "error" ? "text-v2-error" : "text-inherit";
  const bodyClassName =
    data.tone === "info" ? "text-v2-muted-foreground" : textClassName;

  return (
    <V2ChatCard
      role={data.tone === "error" ? "alert" : "status"}
      aria-label={t("label")}
      data-tone={data.tone}
      className={cn(
        "relative flex-col gap-3 sm:flex-row sm:items-center",
        "data-[tone=error]:border-v2-error/30 data-[tone=error]:bg-v2-error/10",
        "data-[tone=warning]:border-v2-warning-tint data-[tone=warning]:bg-v2-warning-tint data-[tone=warning]:text-v2-warning-foreground",
        "data-[tone=info]:bg-v2-subtle",
        "data-[tone=unavailable]:border-v2-track data-[tone=unavailable]:bg-v2-track data-[tone=unavailable]:text-v2-track-foreground",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <Icon
          aria-hidden="true"
          data-icon={data.tone}
          className="mt-0.5 size-5 shrink-0"
        />
        <div className="min-w-0 flex-1 break-words">
          <span className="sr-only">
            {t("tonePrefix", { tone: t(`tone.${data.tone}`) })}
          </span>
          <V2ChatCardHeading className={textClassName}>
            {data.title}
          </V2ChatCardHeading>
          <p className={cn("type-v2-body", bodyClassName)}>{data.text}</p>
        </div>
      </div>
      {data.tone === "error" && data.retry !== undefined ? (
        <V2ChatPromptButton
          actions={actions}
          prompt={data.retry.prompt}
          className={cn(
            actionClassName,
            "border-v2-error bg-transparent text-v2-error hover:bg-v2-error/10",
          )}
        >
          {t("tryAgain")}
        </V2ChatPromptButton>
      ) : null}
      {action === undefined ? null : (
        <Link
          href={actions.linkTo(action.target)}
          className={cn(
            v2PillVariants({ variant: "secondary", size: "compact" }),
            actionClassName,
            "border-current bg-transparent text-inherit hover:bg-transparent hover:underline",
          )}
        >
          {t("open", { screen: nav(action.target.screen) })}
        </Link>
      )}
    </V2ChatCard>
  );
}
