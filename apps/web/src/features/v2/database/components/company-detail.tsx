import { useTranslations } from "next-intl";
import type { Ref } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

import type { DerivedCompany } from "../database-model";
import { companyDetailQuery, detailTableNames } from "../database-queries";
import type { SampleDatabase } from "../../sample-data/database";
import { useDatabaseFormat } from "../use-database-format";
import { companyDetailId } from "./companies-table";
import { HeadcountChart } from "./headcount-chart";

/** Everything held on one company, below the Companies table. */
export function CompanyDetail({
  company,
  dataset,
  headingRef,
  onClose,
}: Readonly<{
  company: DerivedCompany;
  dataset: SampleDatabase;
  headingRef: Ref<HTMLHeadingElement>;
  onClose: () => void;
}>) {
  const t = useTranslations("V2.Database.detail");
  const companies = useTranslations("V2.Database.companies");
  const kinds = useTranslations("V2.Database.kinds");
  const strengths = useTranslations("V2.Database.strengths");
  const sources = useTranslations("V2.Database.sources");
  const display = useDatabaseFormat();

  const status =
    company.trackingStatus === "dormant"
      ? companies("status.dormant")
      : company.isNew
        ? companies("status.new")
        : companies("status.tracked");
  const facts = [
    ["headcount", String(company.headcount)],
    ["change", display.percent(company.sixMonthChange)],
    ["lastRound", company.lastRound],
    ["totalRaised", display.compactDollars(company.totalRaisedUsd)],
    ["openness", String(company.openness)],
    ["status", status],
    [
      "checked",
      display.isToday(company.checkedOn, dataset.today)
        ? companies("checkedToday")
        : display.date(company.checkedOn),
    ],
    ["liveSignals", String(company.liveSignals.length)],
  ] as const;

  return (
    <V2Card
      id={companyDetailId}
      role="region"
      aria-labelledby={`${companyDetailId}-title`}
      className="flex flex-col gap-5 p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-11 items-center justify-center rounded-xl bg-v2-accent-tint type-v2-section-title text-v2-accent"
          >
            {company.name.charAt(0)}
          </span>
          <div className="flex flex-col">
            <h2
              id={`${companyDetailId}-title`}
              ref={headingRef}
              tabIndex={-1}
              className="type-v2-section-title focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
            >
              {company.name}
            </h2>
            <span className="text-v2-muted-foreground">
              {t("subtitle", {
                domain: company.domain,
                industry: company.industry,
              })}
            </span>
          </div>
        </div>
        <V2PillButton variant="secondary" size="compact" onClick={onClose}>
          {t("close")}
        </V2PillButton>
      </div>
      <code
        tabIndex={0}
        className="block overflow-x-auto rounded-[0.625rem] bg-v2-subtle px-3 py-2.5 font-mono type-v2-mono whitespace-nowrap text-v2-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
      >
        {companyDetailQuery(company)}
      </code>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {facts.map(([key, value]) => (
          <div
            key={key}
            className="flex min-w-0 flex-col gap-0.5 rounded-xl bg-v2-subtle px-3.5 py-3"
          >
            <dt className="type-v2-small text-v2-muted-foreground">
              {t(`facts.${key}`)}
            </dt>
            <dd className="font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid items-start gap-4 md:grid-cols-2">
        <HeadcountChart
          months={dataset.headcountMonths}
          series={company.headcountSeries}
        />
        <div className="flex min-w-0 flex-col gap-2.5 rounded-[0.875rem] border border-v2-border p-4">
          <h3 className="flex flex-col gap-0.5 font-semibold">
            {t("liveSignals")}
            <span className="font-mono type-v2-small font-normal text-v2-muted-foreground">
              {detailTableNames.signals}
            </span>
          </h3>
          {company.liveSignals.length === 0 ? (
            <p className="text-v2-muted-foreground">{t("noSignals")}</p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {company.liveSignals.map((signal) => (
                <li
                  key={`${signal.kind}:${signal.occurredOn}`}
                  className="flex flex-col gap-0.5 border-b border-v2-border pb-2.5 last:border-b-0 last:pb-0"
                >
                  <span className="font-semibold">
                    {t("signalTitle", {
                      kind: kinds(signal.kind),
                      strength: strengths(signal.strength),
                    })}
                  </span>
                  <span>{signal.detail}</span>
                  <span className="type-v2-small text-v2-muted-foreground">
                    {t("signalMeta", {
                      source: sources(signal.source),
                      date: display.date(signal.occurredOn),
                      fades:
                        signal.fadesOn === null
                          ? t("whileTrue")
                          : display.date(signal.fadesOn),
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="flex flex-col gap-0.5 font-semibold">
          {t("history")}
          <span className="font-mono type-v2-small font-normal text-v2-muted-foreground">
            {detailTableNames.history}
          </span>
        </h3>
        <ul className="rounded-[0.875rem] border border-v2-border">
          {company.history.map((entry, index) => (
            <li
              key={`${entry.type}:${entry.detail}:${index}`}
              className="grid gap-x-4 border-b border-v2-border px-4 py-2.5 last:border-b-0 sm:grid-cols-[7rem_1fr]"
            >
              <span className="text-v2-muted-foreground">
                {entry.date === null
                  ? t("historyJustNow")
                  : display.date(entry.date)}
              </span>
              <span>
                {t(`historyEntry.${entry.type}`, { detail: entry.detail })}
              </span>
            </li>
          ))}
        </ul>
        <p className="type-v2-small text-v2-muted-foreground">
          {company.entry}
        </p>
      </div>
    </V2Card>
  );
}
