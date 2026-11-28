import { useTranslations } from "next-intl";

import { describeRate } from "@/features/v2/metrics/metrics-figures";
import { useMetricsFormat } from "@/features/v2/metrics/use-metrics-format";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { PipelineFunnelData } from "./schema";

/** The smallest fill a nonzero count gets, so a tiny stage still shows. */
const minimumFill = "3px";

/** A stage's share of the first stage, capped at the full track. */
function fillRatio(count: number, first: number): number {
  return Math.min(1, count / Math.max(1, first));
}

export function PipelineFunnelPart({
  data,
}: V2ChatPartProps<PipelineFunnelData>) {
  const t = useTranslations("V2.Chat.parts.pipelineFunnel");
  const format = useMetricsFormat();
  const first = data.stages[0]?.count ?? 0;

  return (
    <V2ChatCard>
      <V2ChatCardHeading>
        {t("title", {
          role: v2ChatRoleLabel(data.roleId),
          days: data.windowDays,
        })}
      </V2ChatCardHeading>
      <ol aria-label={t("label")} className="flex flex-col gap-3">
        {data.stages.map(({ count, stage }, index) => {
          const previous = data.stages[index - 1];
          const rate =
            previous === undefined ? null : describeRate(count, previous.count);

          return (
            <li
              key={stage}
              className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(6rem,9rem)_minmax(0,1fr)_3rem_minmax(8.5rem,auto)]"
            >
              <span className="min-w-0 type-v2-body sm:order-1">
                {t(`stage.${stage}`)}
              </span>
              <span className="text-right type-v2-body font-semibold tabular-nums sm:order-3">
                {format.count(count)}
              </span>
              <span
                aria-hidden="true"
                className="col-span-2 h-1.5 overflow-hidden rounded-full bg-v2-track sm:order-2 sm:col-span-1"
              >
                <span
                  className="block h-full rounded-full bg-v2-accent"
                  style={{
                    width: `${fillRatio(count, first) * 100}%`,
                    minWidth: count > 0 ? minimumFill : undefined,
                  }}
                />
              </span>
              {rate === null ? null : (
                <span className="col-span-2 min-w-0 type-v2-small text-v2-muted-foreground tabular-nums sm:order-4 sm:col-span-1">
                  {rate.kind === "rate"
                    ? t("conversion", { rate: format.percent(rate.ratio) })
                    : t("tooFew")}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </V2ChatCard>
  );
}
