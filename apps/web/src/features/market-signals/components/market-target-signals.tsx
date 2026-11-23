import { ChevronDownIcon } from "lucide-react";
import type { Route } from "next";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

import type { TargetMarketCellView } from "../market-signals-state";
import { MarketSignalSummary } from "./market-signal-summary";

const detailRoute = (marketCompanyId: string) =>
  `/beta/market-signals/${marketCompanyId}` as Route;

/**
 * The market side of a company in the Companies list, as a line in its cell. A company no market
 * company matches, or with nothing live, is one sentence of plain text. One with live signals is a
 * disclosure whose button counts the signals and never shows the score; the score is drawn only
 * inside the open panel, beside the signals. A read that failed draws nothing here, because the
 * page says so once above the list.
 */
export function MarketTargetDisclosure({
  cell,
}: Readonly<{ cell: TargetMarketCellView }>) {
  const t = useTranslations("Product.MarketSignals.target");

  if (cell.status === "unavailable") return null;
  if (cell.status === "untracked") {
    return (
      <p className="type-caption text-muted-foreground">{t("untracked")}</p>
    );
  }
  if (cell.summary.liveSignalCount === 0) {
    return <p className="type-caption text-muted-foreground">{t("noLive")}</p>;
  }
  return (
    <Collapsible>
      <CollapsibleTrigger
        render={<Button className="-ml-2 h-auto" size="sm" variant="ghost" />}
      >
        <ChevronDownIcon aria-hidden="true" data-icon="inline-start" />
        {t("trigger", { count: cell.summary.liveSignalCount })}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-2 rounded-md bg-muted p-3">
          <MarketSignalSummary
            detailHref={detailRoute(cell.marketCompanyId)}
            summary={cell.summary}
          />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * The market side of the company whose search found a person, on a review card: the signals with
 * the score beside them under a heading that names the company. A company no market company
 * matches says so in a sentence, and a read that failed says the signals could not be loaded
 * without hiding the card.
 */
export function MarketTargetSection({
  cell,
  companyName,
}: Readonly<{ cell: TargetMarketCellView; companyName: string }>) {
  const t = useTranslations("Product.MarketSignals.target");

  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h4 className="type-section-title">
        {t("sectionTitle", { company: companyName })}
      </h4>
      {cell.status === "unavailable" ? (
        <p className="type-body text-muted-foreground">
          {t("unavailableCard")}
        </p>
      ) : cell.status === "untracked" ? (
        <p className="type-body text-muted-foreground">{t("untracked")}</p>
      ) : (
        <MarketSignalSummary
          detailHref={detailRoute(cell.marketCompanyId)}
          summary={cell.summary}
        />
      )}
    </section>
  );
}
