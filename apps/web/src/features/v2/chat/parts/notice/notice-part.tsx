import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { V2ChatTargetLink } from "../target-link";
import type { NoticeData } from "./schema";

export function NoticePart({ actions, data }: V2ChatPartProps<NoticeData>) {
  const t = useTranslations("V2.Chat.parts.notice");

  return (
    <V2ChatCard
      role="group"
      aria-label={t("label")}
      data-tone={data.tone}
      className="data-[tone=error]:border-v2-error data-[tone=warning]:bg-v2-warning-tint"
    >
      <div className="flex flex-wrap items-center gap-2">
        <V2Tag tone={data.tone === "warning" ? "warning" : "outline"}>
          {t(`tone.${data.tone}`)}
        </V2Tag>
        <V2ChatCardHeading>{data.title}</V2ChatCardHeading>
      </div>
      <p className="type-v2-body">{data.text}</p>
      {data.action === undefined ? null : (
        <V2ChatTargetLink
          actions={actions}
          target={data.action.target}
          withPrefix
        />
      )}
    </V2ChatCard>
  );
}
