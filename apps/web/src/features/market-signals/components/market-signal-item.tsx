import { SignalHighIcon, SignalLowIcon, SignalMediumIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";

import type { MarketSignalItemView } from "../market-signals-state";
import { MarketSignalSourceLink } from "./market-signal-source-link";
import { useMarketDay } from "./use-market-day";

export const strengthIcon = {
  high: SignalHighIcon,
  low: SignalLowIcon,
  medium: SignalMediumIcon,
} as const satisfies Record<
  MarketSignalItemView["strength"],
  typeof SignalHighIcon
>;

/**
 * The kind of a signal and its strength as words, with an icon beside the strength, the day it
 * happened or began, and where it came from: the publisher's page for news, the kind of data for a
 * rule over the company's own figures. A tender offer also says it appears only when it is reported
 * publicly. A signal that names a team says which team and that it counts for roles on that team only,
 * in words, because it is not in the company's score. No meaning rests on colour, and no figure of a
 * rule's evidence is shown.
 */
export function MarketSignalItem({
  signal,
}: Readonly<{ signal: MarketSignalItemView }>) {
  const t = useTranslations("Product.MarketSignals");
  const day = useMarketDay();
  const Icon = strengthIcon[signal.strength];

  return (
    <li className="flex min-w-0 flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="type-body font-medium break-words">
          {t(`kinds.${signal.kind}`)}
        </span>
        <Badge variant="outline">
          <Icon aria-hidden="true" />
          {t(`strengths.${signal.strength}`)}
        </Badge>
      </div>
      <p className="type-caption break-words text-muted-foreground">
        {signal.source.type === "news"
          ? t("item.happened", { date: day(signal.occurredOn) })
          : t("item.since", { date: day(signal.occurredOn) })}
      </p>
      {signal.kind === "tender_offer" ? (
        <p className="type-caption break-words text-muted-foreground">
          {t("coverage.tender_offer")}
        </p>
      ) : null}
      {signal.functionKey !== null ? (
        <>
          <p className="type-caption break-words text-muted-foreground">
            {t("item.team", { team: t(`functions.${signal.functionKey}`) })}
          </p>
          <p className="type-caption break-words text-muted-foreground">
            {t("item.teamOnly")}
          </p>
        </>
      ) : null}
      <p className="type-caption break-words text-muted-foreground">
        {signal.source.type === "news" ? (
          <>
            <span>{t("item.source")}</span>{" "}
            <MarketSignalSourceLink
              publisher={signal.source.publisher}
              url={signal.source.url}
            />
          </>
        ) : (
          t(`origins.${signal.source.basis}`)
        )}
      </p>
    </li>
  );
}
