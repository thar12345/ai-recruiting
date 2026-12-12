import { useTranslations } from "next-intl";

import type { AutonomousSourcingCostView } from "@/features/autonomous-sourcing/autonomous-sourcing-activity-state";
import { cn } from "@/lib/utils";

/**
 * A cost as the cap counted it. An exact cost is the amount. A cost with unknown parts
 * says how many are unknown, shows what is known, and names the amount the cap counted
 * for them on a second line, so it is never read as `$0.00` and never as exact. The
 * amount is a figure to the micro-dollar the cap counts, which a cent would round away.
 */
export function AutonomousSourcingSpendAmount({
  className,
  cost,
}: Readonly<{ className?: string; cost: AutonomousSourcingCostView }>) {
  const t = useTranslations("Product.AutonomousSourcing.role.activity.amount");

  return (
    <span className={cn("inline-flex flex-col gap-0.5", className)}>
      <span className="tabular-nums">
        {cost.kind === "none"
          ? t("none", { amount: 0 })
          : cost.kind === "exact"
            ? t("exact", { amount: cost.amountUsd })
            : cost.kind === "partly_unknown"
              ? t("partlyUnknown", {
                  count: cost.unknownCount,
                  known: cost.knownUsd,
                })
              : t("unknown", { count: cost.unknownCount })}
      </span>
      {cost.kind === "partly_unknown" || cost.kind === "unknown" ? (
        <span className="type-caption text-muted-foreground tabular-nums">
          {t("counted", { amount: cost.countedUsd })}
        </span>
      ) : null}
    </span>
  );
}
