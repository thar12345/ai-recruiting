import { CircleMinusIcon, CirclePlusIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";

import type { MarketSignalChangeItemView } from "../market-signals-state";
import { useMarketDay } from "./use-market-day";

/**
 * Signals that gained or lost their place in a company's score. Each change says Gained or Lost in
 * a word beside an icon, names the kind and strength (and the team, for a signal that names one), says
 * why, and gives the day. A tender offer
 * also says it appears only when it is reported publicly. The overview links each company; its own
 * page does not.
 */
export function MarketSignalChanges({
  changes,
  label,
  linkCompanies,
}: Readonly<{
  changes: readonly MarketSignalChangeItemView[];
  label: string;
  linkCompanies: boolean;
}>) {
  const t = useTranslations("Product.MarketSignals");
  const day = useMarketDay();

  return (
    <ul aria-label={label} className="rounded-lg border bg-card">
      {changes.map((change) => {
        const Icon =
          change.change === "gained" ? CirclePlusIcon : CircleMinusIcon;
        return (
          <li
            className="flex min-w-0 flex-col gap-1 border-b p-4 last:border-b-0"
            key={change.changeId}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">
                <Icon aria-hidden="true" />
                {t(`changes.${change.change}`)}
              </Badge>
              {linkCompanies ? (
                <Link
                  className="type-body font-medium break-words underline-offset-4 hover:underline"
                  href={
                    `/beta/market-signals/${change.marketCompanyId}` as Route
                  }
                >
                  {change.companyName}
                </Link>
              ) : null}
            </div>
            <p className="type-body break-words">
              {change.signal.functionKey === null
                ? t("changes.signal", {
                    kind: t(`kinds.${change.signal.kind}`),
                    strength: t(`strengths.${change.signal.strength}`),
                  })
                : t("changes.teamSignal", {
                    kind: t(`kinds.${change.signal.kind}`),
                    strength: t(`strengths.${change.signal.strength}`),
                    team: t(`functions.${change.signal.functionKey}`),
                  })}
            </p>
            {change.signal.kind === "tender_offer" ? (
              <p className="type-caption break-words text-muted-foreground">
                {t("coverage.tender_offer")}
              </p>
            ) : null}
            <p className="type-caption break-words text-muted-foreground">
              {t("changes.why", {
                date: day(change.changedOn),
                reason: t(`changes.reasons.${change.reason}`),
              })}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
