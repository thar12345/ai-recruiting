import { useFormatter, useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import { metricTilesMinimum, type MetricTilesData } from "./schema";

function Tile({
  caption,
  label,
  value,
}: Readonly<{ caption: string; label: string; value: string }>) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg bg-v2-subtle p-3">
      <span className="type-v2-small text-v2-muted-foreground">{label}</span>
      <span className="type-v2-figure-compact">{value}</span>
      <span className="type-v2-small text-v2-muted-foreground">{caption}</span>
    </div>
  );
}

export function MetricTilesPart({ data }: V2ChatPartProps<MetricTilesData>) {
  const t = useTranslations("V2.Chat.parts.metricTiles");
  const format = useFormatter();

  function rate(count: number, total: number): string {
    return total >= metricTilesMinimum
      ? format.number(count / total, {
          style: "percent",
          maximumFractionDigits: 0,
        })
      : t("notEnough");
  }

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <V2ChatCardHeading>{t("label")}</V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {v2ChatRoleLabel(data.roleId)}
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Tile
          label={t("approvalRate")}
          value={rate(data.approval.approved, data.approval.decided)}
          caption={t("approvalCount", {
            approved: data.approval.approved,
            decided: data.approval.decided,
          })}
        />
        <Tile
          label={t("replyRate")}
          value={rate(data.reply.replied, data.reply.contacted)}
          caption={t("replyCount", {
            replied: data.reply.replied,
            contacted: data.reply.contacted,
          })}
        />
      </div>
      <p className="type-v2-small text-v2-muted-foreground">
        {t("minimum", { count: metricTilesMinimum })}
      </p>
    </V2ChatCard>
  );
}
