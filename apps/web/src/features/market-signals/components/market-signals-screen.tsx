import { ChartNoAxesColumnIcon, CircleAlertIcon } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { DocumentTitle } from "@/components/document-title";
import { PageHeader } from "@/components/product/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

import type {
  MarketSignalsOverviewState,
  MarketSignalsOverviewView,
} from "../market-signals-state";
import { MarketSignalChanges } from "./market-signal-changes";
import { MarketSignalSummary } from "./market-signal-summary";
import { MarketSignalsRetry } from "./market-signals-retry";
import { useMarketDay } from "./use-market-day";

function Summary({ view }: Readonly<{ view: MarketSignalsOverviewView }>) {
  const t = useTranslations("Product.MarketSignals.overview");
  const day = useMarketDay();

  return (
    <p className="type-body text-muted-foreground">
      {t("counts", {
        dormant: view.dormantCount,
        tracked: view.trackedCount,
      })}{" "}
      {view.latestScoredOn === null
        ? t("neverScored")
        : t("latestScored", { date: day(view.latestScoredOn) })}
    </p>
  );
}

function Changes({ view }: Readonly<{ view: MarketSignalsOverviewView }>) {
  const t = useTranslations("Product.MarketSignals.overview");

  return (
    <section
      aria-labelledby="market-signals-changes"
      className="flex flex-col gap-3"
    >
      <h2 className="type-section-title" id="market-signals-changes">
        {t("changesTitle")}
      </h2>
      {view.changes.length === 0 ? (
        <p className="type-body text-muted-foreground">{t("noChanges")}</p>
      ) : (
        <MarketSignalChanges
          changes={view.changes}
          label={t("changesTitle")}
          linkCompanies
        />
      )}
      {view.changesTruncated ? (
        <p className="type-body text-muted-foreground">
          {t("changesTruncated", { count: view.changes.length })}
        </p>
      ) : null}
    </section>
  );
}

function Companies({ view }: Readonly<{ view: MarketSignalsOverviewView }>) {
  const t = useTranslations("Product.MarketSignals.overview");

  return (
    <section
      aria-labelledby="market-signals-companies"
      className="flex flex-col gap-3"
    >
      <h2 className="type-section-title" id="market-signals-companies">
        {t("companiesTitle")}
      </h2>
      {view.companies.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <ChartNoAxesColumnIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t("empty.title")}</EmptyTitle>
            <EmptyDescription>{t("empty.description")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul aria-label={t("companiesTitle")} className="flex flex-col gap-3">
          {view.companies.map((company) => {
            const href =
              `/beta/market-signals/${company.marketCompanyId}` as Route;
            return (
              <li
                className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4"
                key={company.marketCompanyId}
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <h3 className="type-card-title break-words">
                    <Link
                      className="underline-offset-4 hover:underline"
                      href={href}
                    >
                      {company.name}
                    </Link>
                  </h3>
                  <p className="type-caption break-words text-muted-foreground">
                    {company.domain ?? t("noWebsite")}
                  </p>
                </div>
                <MarketSignalSummary
                  detailHref={href}
                  summary={company.summary}
                />
              </li>
            );
          })}
        </ul>
      )}
      {view.companiesTruncated ? (
        <p className="type-body text-muted-foreground">
          {t("companiesTruncated", {
            count: view.companies.length,
            tracked: view.trackedCount,
          })}
        </p>
      ) : null}
    </section>
  );
}

/**
 * The companies the engine tracks with their live signals and score, and the signals that changed
 * today (UTC). It is read only: no form, and the only button is Try again when the read failed. A
 * failed read is an alert, never an empty list.
 */
export function MarketSignalsScreen({
  state,
}: Readonly<{ state: MarketSignalsOverviewState }>) {
  const t = useTranslations("Product.MarketSignals");

  return (
    <div className="flex min-h-svh flex-col">
      <DocumentTitle>{t("title")}</DocumentTitle>
      <PageHeader description={t("description")} title={t("title")} />
      <div className="flex flex-col gap-6 p-4 sm:p-6">
        {state.status === "unavailable" ? (
          <>
            <Alert variant="destructive">
              <CircleAlertIcon aria-hidden="true" />
              <AlertTitle>{t("unavailable.title")}</AlertTitle>
              <AlertDescription>
                {t("unavailable.description")}
              </AlertDescription>
            </Alert>
            <div>
              <MarketSignalsRetry />
            </div>
          </>
        ) : (
          <>
            <Summary view={state.view} />
            <Changes view={state.view} />
            <Companies view={state.view} />
          </>
        )}
      </div>
    </div>
  );
}
