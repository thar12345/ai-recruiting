import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { V2ChatPromptButton } from "../chat-prompt-button";
import { V2ChatTargetLink } from "../target-link";
import type { ResultListData } from "./schema";

export function ResultListPart({
  actions,
  data,
}: V2ChatPartProps<ResultListData>) {
  const t = useTranslations("V2.Chat.parts.resultList");

  return (
    <V2ChatCard>
      <V2ChatCardHeading>{data.title ?? t("label")}</V2ChatCardHeading>
      <ul className="flex flex-col gap-3">
        {data.items.map((item, index) => (
          <li
            key={`${index}-${item.title}`}
            className="flex flex-col items-start gap-1 border-t border-v2-border pt-3 first:border-t-0 first:pt-0"
          >
            <span className="type-v2-body font-semibold">{item.title}</span>
            <p className="type-v2-small text-v2-muted-foreground">{item.sub}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {item.target === undefined ? null : (
                <V2ChatTargetLink actions={actions} target={item.target} />
              )}
              {item.ask === undefined ? null : (
                <V2ChatPromptButton actions={actions} prompt={item.ask}>
                  {t("ask")}
                </V2ChatPromptButton>
              )}
            </div>
          </li>
        ))}
      </ul>
    </V2ChatCard>
  );
}
