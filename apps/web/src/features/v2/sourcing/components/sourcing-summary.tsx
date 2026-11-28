import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";

import type {
  SampleCycle,
  SampleMonthlyCapUsd,
  SamplePause,
} from "../../sample-data/sourcing";

function Figure({
  children,
  label,
}: Readonly<{ children: ReactNode; label: string }>) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="type-v2-label tracking-table-heading text-v2-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}

/** Where this role's sourcing stands: cycle, queue, approvals, spend, next. */
export function SourcingSummary({
  approvedThisWeek,
  awaitingReview,
  enabled,
  latestCycle,
  monthlyCapUsd,
  pause,
  spendThisMonthUsd,
  weeklyApprovalTarget,
}: Readonly<{
  approvedThisWeek: number;
  awaitingReview: number;
  enabled: boolean;
  latestCycle: SampleCycle | undefined;
  monthlyCapUsd: SampleMonthlyCapUsd;
  pause: SamplePause | null;
  spendThisMonthUsd: number;
  weeklyApprovalTarget: number;
}>) {
  const t = useTranslations("V2.Sourcing.summary");
  const paused = enabled && pause !== null;

  function cycleText(): string {
    if (!enabled) return t("cycle.off");
    if (latestCycle === undefined) return t("cycle.none");
    if (paused) return t("cycle.paused", { number: latestCycle.number });
    return t("cycle.running", {
      number: latestCycle.number,
      status: latestCycle.status,
    });
  }

  function nextText(): string {
    if (!enabled) return t("next.notScheduled");
    if (paused) return t("next.paused");
    if (latestCycle?.status === "reviewing") {
      return t("next.afterReview", { number: latestCycle.number });
    }
    return t("next.soon");
  }

  return (
    <V2Card role="group" aria-label={t("label")}>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-4 px-5 py-4 sm:grid-cols-2 lg:grid-cols-5">
        <Figure label={t("cycle.title")}>{cycleText()}</Figure>
        <Figure label={t("awaiting.title")}>{awaitingReview}</Figure>
        <Figure label={t("approved.title")}>
          {t("approved.value", {
            count: approvedThisWeek,
            target: weeklyApprovalTarget,
          })}
        </Figure>
        <Figure label={t("spend.title")}>
          {monthlyCapUsd === null
            ? t("spend.uncapped", { spent: spendThisMonthUsd })
            : t("spend.capped", {
                spent: spendThisMonthUsd,
                cap: monthlyCapUsd,
              })}
        </Figure>
        <Figure label={t("next.title")}>{nextText()}</Figure>
      </dl>
    </V2Card>
  );
}
