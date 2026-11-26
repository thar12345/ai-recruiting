import {
  autonomousSourcingReviewMetricsSplits,
  autonomousSourcingReviewMetricsWindows,
} from "@provena/domain";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";
import {
  autonomousSourcingMetricsHref,
  type AutonomousSourcingMetricsChoice,
} from "@/features/autonomous-sourcing/autonomous-sourcing-metrics-query";

/** One choice: a link to the same page, marked current when it is the choice made. */
function ChoiceLink({
  current,
  href,
  label,
}: Readonly<{ current: boolean; href: string; label: string }>) {
  const variant = current ? "secondary" : "outline";

  return (
    <Link
      aria-current={current ? "true" : undefined}
      className={buttonVariants({ variant })}
      href={href as Route}
    >
      {label}
    </Link>
  );
}

/**
 * The window and the split of a Metrics page, as links to the same page with another choice.
 * Each is a link, so the page works with no script and the address says what it shows. The
 * current choice carries `aria-current`.
 */
export function AutonomousSourcingMetricsControls({
  choice,
  path,
}: Readonly<{
  choice: AutonomousSourcingMetricsChoice;
  /** The path of the page, without a query. */
  path: string;
}>) {
  const t = useTranslations("Product.AutonomousSourcing.metrics.controls");

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:gap-6">
      <div
        aria-labelledby="metrics-window-label"
        className="flex flex-col gap-1"
        role="group"
      >
        <span
          className="type-label text-muted-foreground"
          id="metrics-window-label"
        >
          {t("windowLabel")}
        </span>
        <div className="flex flex-wrap gap-1">
          {autonomousSourcingReviewMetricsWindows.map((window) => (
            <ChoiceLink
              current={choice.window === window}
              href={autonomousSourcingMetricsHref(path, { ...choice, window })}
              key={window}
              label={t(`windows.${window}`)}
            />
          ))}
        </div>
      </div>
      <div
        aria-labelledby="metrics-split-label"
        className="flex flex-col gap-1"
        role="group"
      >
        <span
          className="type-label text-muted-foreground"
          id="metrics-split-label"
        >
          {t("splitLabel")}
        </span>
        <div className="flex flex-wrap gap-1">
          {autonomousSourcingReviewMetricsSplits.map((split) => (
            <ChoiceLink
              current={choice.split === split}
              href={autonomousSourcingMetricsHref(path, { ...choice, split })}
              key={split}
              label={t(`splits.${split}`)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
