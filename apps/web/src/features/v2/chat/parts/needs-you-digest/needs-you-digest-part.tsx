import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import { NeedsYouDigestRow } from "./needs-you-digest-row";
import type { NeedsYouDigestData } from "./schema";

export function NeedsYouDigestPart({
  actions,
  data,
}: V2ChatPartProps<NeedsYouDigestData>) {
  const t = useTranslations("V2.Chat.parts.needsYouDigest");
  const roleLabel = v2ChatRoleLabel(data.roleId);

  return (
    <V2ChatCard data-state={data.state}>
      <div className="flex flex-col gap-0.5 border-b border-v2-border pb-3">
        <p className="type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase">
          {t("label")}
        </p>
        <V2ChatCardHeading>{roleLabel}</V2ChatCardHeading>
      </div>
      {data.state === "clear" ? (
        <p className="type-v2-body text-v2-muted-foreground">
          {data.sourcing === "paused" ? t("empty.paused") : t("empty.running")}
        </p>
      ) : (
        <ul
          aria-label={t("listLabel", { role: roleLabel })}
          className="divide-y divide-v2-border"
        >
          {data.items.map((item, index) => (
            <NeedsYouDigestRow
              key={`${index}-${item.kind}`}
              actions={actions}
              item={item}
            />
          ))}
        </ul>
      )}
    </V2ChatCard>
  );
}
