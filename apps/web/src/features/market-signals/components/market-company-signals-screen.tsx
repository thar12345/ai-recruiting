import { ArrowLeftIcon, CircleAlertIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { DocumentTitle } from "@/components/document-title";
import { PageHeader } from "@/components/product/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";

import type { MarketSignalFunctionKey } from "@provena/domain";

import type {
  MarketCompanyState,
  MarketTeamOpennessState,
} from "../market-signals-state";
import { MarketCompanyListing } from "./market-company-listing";
import { MarketCompanyTeamOpenness } from "./market-company-team-openness";
import { MarketSignalChanges } from "./market-signal-changes";
import { MarketSignalSummary } from "./market-signal-summary";
import { MarketSignalsRetry } from "./market-signals-retry";

/**
 * One company: its live signals with the score beside them, how open it is for a role on a chosen
 * team, the day it was listed with the form that changes it, and the changes of the last 90 days.
 * The team is chosen with links to this page, so the listing form is the only form on the page. A
 * failed read is an alert, never an empty page, and a failed read of the team's openness leaves
 * the rest of the page whole.
 */
export function MarketCompanySignalsScreen({
  state,
  team = null,
  teamOpenness = { status: "not_chosen" },
}: Readonly<{
  state: Exclude<MarketCompanyState, { status: "not_found" }>;
  /** The team chosen in the address, null when none is. */
  team?: MarketSignalFunctionKey | null;
  teamOpenness?: MarketTeamOpennessState;
}>) {
  const t = useTranslations("Product.MarketSignals");

  if (state.status === "unavailable") {
    return (
      <div className="flex min-h-svh flex-col">
        <DocumentTitle>{t("detail.fallbackTitle")}</DocumentTitle>
        <PageHeader title={t("detail.fallbackTitle")} />
        <div className="flex flex-col gap-4 p-4 sm:p-6">
          <Alert variant="destructive">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{t("unavailable.title")}</AlertTitle>
            <AlertDescription>{t("unavailable.description")}</AlertDescription>
          </Alert>
          <div>
            <MarketSignalsRetry />
          </div>
        </div>
      </div>
    );
  }

  const { view } = state;
  return (
    <div className="flex min-h-svh flex-col">
      <DocumentTitle>{view.name}</DocumentTitle>
      <PageHeader
        action={
          <Badge variant="outline">
            {t(`detail.status.${view.trackingStatus}`)}
          </Badge>
        }
        description={view.domain ?? t("overview.noWebsite")}
        title={view.name}
      />
      <div className="flex flex-col gap-6 p-4 sm:p-6">
        <Link
          className="inline-flex w-fit items-center gap-1 type-body underline-offset-4 hover:underline"
          href={"/beta/market-signals" as Route}
        >
          <ArrowLeftIcon aria-hidden="true" className="size-4" />
          {t("detail.back")}
        </Link>
        <section
          aria-labelledby="market-company-signals"
          className="flex flex-col gap-3"
        >
          <h2 className="type-section-title" id="market-company-signals">
            {t("detail.signalsTitle")}
          </h2>
          <MarketSignalSummary summary={view.summary} />
        </section>
        <MarketCompanyTeamOpenness
          dormant={view.trackingStatus === "dormant"}
          openness={teamOpenness}
          path={`/beta/market-signals/${view.marketCompanyId}`}
          team={team}
        />
        <MarketCompanyListing
          listing={view.listing}
          marketCompanyId={view.marketCompanyId}
          todayUtc={view.todayUtc}
        />
        <section
          aria-labelledby="market-company-changes"
          className="flex flex-col gap-3"
        >
          <h2 className="type-section-title" id="market-company-changes">
            {t("detail.changesTitle")}
          </h2>
          {view.changes.length === 0 ? (
            <p className="type-body text-muted-foreground">
              {t("detail.noChanges")}
            </p>
          ) : (
            <MarketSignalChanges
              changes={view.changes}
              label={t("detail.changesTitle")}
              linkCompanies={false}
            />
          )}
          {view.changesTruncated ? (
            <p className="type-body text-muted-foreground">
              {t("detail.changesTruncated", { count: view.changes.length })}
            </p>
          ) : null}
        </section>
      </div>
    </div>
  );
}
