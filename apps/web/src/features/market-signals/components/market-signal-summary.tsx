import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import type { MarketSignalSummaryView } from "../market-signals-state";
import { MarketSignalItem } from "./market-signal-item";
import { useMarketDay } from "./use-market-day";

/**
 * The live signals of a company and, only beside them, the score they add up to. This is the one
 * component that draws a score: the view carries the number only while it counts and every live
 * signal that makes it up is listed, so the number is always drawn with its list. A stale score is
 * drawn as the last known signals with their day and no number, a company never scored says so, and
 * a list cut short says how many live signals there are and hides the number. A link to the
 * company page lists the rest when one is given.
 */
export function MarketSignalSummary({
  detailHref,
  summary,
}: Readonly<{
  detailHref?: Route;
  summary: MarketSignalSummaryView;
}>) {
  const t = useTranslations("Product.MarketSignals.summary");
  const day = useMarketDay();
  const stale = summary.scoreState === "stale" && summary.scoredOn !== null;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {summary.score !== null && summary.scoredOn !== null ? (
        <p className="type-body break-words">
          <span className="font-medium">
            {t("score", { score: summary.score })}
          </span>{" "}
          <span className="text-muted-foreground">
            {t("scoredOn", { date: day(summary.scoredOn) })}
          </span>
        </p>
      ) : null}
      {stale ? (
        <p className="type-body break-words text-muted-foreground">
          {t("stale", { date: day(summary.scoredOn!) })}
        </p>
      ) : null}
      {summary.scoreState === "unscored" ? (
        <p className="type-body break-words text-muted-foreground">
          {t("unscored")}
        </p>
      ) : null}
      {summary.signalsTruncated ? (
        <p className="type-body break-words text-muted-foreground">
          {t("truncated", {
            count: summary.liveSignalCount,
            shown: summary.signals.length,
          })}{" "}
          {detailHref === undefined ? null : (
            <Link
              className="text-foreground underline underline-offset-4"
              href={detailHref}
            >
              {t("showAll", { count: summary.liveSignalCount })}
            </Link>
          )}
        </p>
      ) : null}
      {summary.signals.length === 0 ? (
        <p className="type-body break-words text-muted-foreground">
          {t("none")}
        </p>
      ) : (
        <ul
          aria-label={
            stale
              ? t("lastKnown", { date: day(summary.scoredOn!) })
              : t("signalsLabel")
          }
          className="flex flex-col gap-3"
        >
          {summary.signals.map((signal) => (
            <MarketSignalItem key={signal.signalId} signal={signal} />
          ))}
        </ul>
      )}
    </div>
  );
}
