import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { useMetricsFormat } from "@/features/v2/metrics/use-metrics-format";
import type { Rate } from "@/features/v2/metrics/metrics-figures";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import { metricTiles } from "./metric-tiles-figures";
import type { MetricTilesData } from "./schema";

function Tile({
  caption,
  label,
  value,
}: Readonly<{ caption: string; label: string; value: ReactNode }>) {
  return (
    <V2ChatCard className="min-w-0 gap-1 break-words">
      <dt className="type-v2-small text-v2-muted-foreground">{label}</dt>
      <dd className="type-v2-figure-compact tabular-nums">{value}</dd>
      <dd className="type-v2-small text-v2-muted-foreground">{caption}</dd>
    </V2ChatCard>
  );
}

export function MetricTilesPart({ data }: V2ChatPartProps<MetricTilesData>) {
  const t = useTranslations("V2.Chat.parts.metricTiles");
  const format = useMetricsFormat();
  const headingId = useId();

  function rateValue(rate: Rate): string {
    return rate.kind === "rate"
      ? format.percent(rate.ratio)
      : t("ofCount", { count: rate.numerator, total: rate.denominator });
  }

  return (
    <section aria-labelledby={headingId} className="relative">
      <h3 id={headingId} className="sr-only">
        {t("label", {
          role: v2ChatRoleLabel(data.roleId),
          days: data.windowDays,
        })}
      </h3>
      <dl className="grid grid-cols-2 gap-3 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none">
        {metricTiles(data).map((tile) => {
          switch (tile.id) {
            case "approval":
              return (
                <Tile
                  key={tile.id}
                  label={t("approval.label")}
                  value={rateValue(tile.rate)}
                  caption={
                    tile.rate.kind === "rate"
                      ? t("approval.sample", {
                          approved: tile.rate.numerator,
                          decided: tile.rate.denominator,
                        })
                      : t("approval.tooFew", { needed: tile.rate.needed })
                  }
                />
              );
            case "reply":
              return (
                <Tile
                  key={tile.id}
                  label={t("reply.label")}
                  value={rateValue(tile.rate)}
                  caption={
                    tile.rate.kind === "rate"
                      ? t("reply.sample", {
                          replied: tile.rate.numerator,
                          contacted: tile.rate.denominator,
                        })
                      : t("reply.tooFew", { needed: tile.rate.needed })
                  }
                />
              );
            case "cost":
              return (
                <Tile
                  key={tile.id}
                  label={t("cost.label")}
                  value={format.money(tile.cents)}
                  caption={t("cost.spent", {
                    amount: format.money(tile.spentCents),
                  })}
                />
              );
            case "decisionTime":
              return (
                <Tile
                  key={tile.id}
                  label={t("decisionTime.label")}
                  value={format.duration(tile.medianSeconds)}
                  caption={t("decisionTime.sample", {
                    time: format.duration(tile.p90Seconds),
                  })}
                />
              );
          }
        })}
      </dl>
    </section>
  );
}
