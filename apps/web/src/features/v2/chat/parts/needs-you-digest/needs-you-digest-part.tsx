import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import { V2ChatTargetLink } from "../target-link";
import type { NeedsYouDigestData } from "./schema";

export function NeedsYouDigestPart({
  actions,
  data,
}: V2ChatPartProps<NeedsYouDigestData>) {
  const t = useTranslations("V2.Chat.parts.needsYouDigest");

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <V2ChatCardHeading>{t("label")}</V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {v2ChatRoleLabel(data.roleId)}
        </p>
      </div>
      {data.items.length === 0 ? (
        <p className="type-v2-body text-v2-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.items.map((item, index) => (
            <li
              key={`${index}-${item.title}`}
              className="flex flex-col items-start gap-1 border-t border-v2-border pt-3 first:border-t-0 first:pt-0"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="type-v2-body font-semibold">{item.title}</span>
                {item.urgent ? (
                  <V2Tag tone="warning">{t("urgent")}</V2Tag>
                ) : null}
              </div>
              <p className="type-v2-small text-v2-muted-foreground">
                {item.reason}
              </p>
              <V2ChatTargetLink actions={actions} target={item.target} />
            </li>
          ))}
        </ul>
      )}
    </V2ChatCard>
  );
}
