import { useTranslations } from "next-intl";

import type { AutonomousSourcingRateView } from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-state";
import { cn } from "@/lib/utils";

/**
 * One approval rate with the two numbers behind it: approved of decided, and decided of shown.
 * Below the minimum number of decisions it shows no percentage, only how many decisions there
 * are and how many are needed. The `stat` variant leads with the percentage or the words that
 * stand for it, for the figures at the top of a page, so it says "too few" once; the `cell`
 * variant is for a table and says it in a sentence.
 */
export function AutonomousSourcingApprovalRate({
  rate,
  variant = "cell",
}: Readonly<{
  rate: AutonomousSourcingRateView;
  variant?: "cell" | "stat";
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.rate");

  return (
    <div className="flex flex-col gap-0.5">
      {variant === "stat" ? (
        <span className="type-card-title font-semibold tabular-nums">
          {rate.kind === "rate"
            ? t("percent", { percent: rate.fraction })
            : t("tooFewHeadline")}
        </span>
      ) : null}
      <span
        className={cn(
          "tabular-nums",
          variant === "cell" ? "font-medium" : "type-body",
        )}
      >
        {rate.kind === "rate"
          ? variant === "cell"
            ? t("approved", {
                approved: rate.approved,
                decided: rate.decided,
                percent: rate.fraction,
              })
            : t("counts", { approved: rate.approved, decided: rate.decided })
          : variant === "cell"
            ? t("tooFew", { decided: rate.decided, needed: rate.needed })
            : t("tooFewDetail", { decided: rate.decided, needed: rate.needed })}
      </span>
      <span className="type-caption text-muted-foreground tabular-nums">
        {t("coverage", { decided: rate.decided, shown: rate.shown })}
      </span>
    </div>
  );
}
