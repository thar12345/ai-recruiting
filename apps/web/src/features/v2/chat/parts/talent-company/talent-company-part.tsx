import { useFormatter, useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard } from "../chat-card";
import { HeadcountSparkline } from "./headcount-sparkline";
import type { TalentCompanyData } from "./schema";
import {
  checkedToday,
  liveSignals,
  sixMonthChange,
} from "./talent-company-model";

export function TalentCompanyPart({
  data,
}: V2ChatPartProps<TalentCompanyData>) {
  const t = useTranslations("V2.Chat.parts.talentCompany");
  const format = useFormatter();
  const day = (at: number) => format.dateTime(new Date(at), "dayMonth");
  const latest = data.headcountSeries.at(-1)?.headcount ?? 0;
  const signals = liveSignals(data);
  const facts = [
    ["headcount", format.number(latest)],
    [
      "change",
      format.number(sixMonthChange(data.headcountSeries), {
        style: "percent",
        maximumFractionDigits: 0,
        signDisplay: "exceptZero",
      }),
    ],
    ["lastRound", data.lastRound ?? t("facts.unknown")],
    [
      "raised",
      data.raisedUsd === null
        ? t("facts.unknown")
        : format.number(data.raisedUsd, {
            style: "currency",
            currency: "USD",
            notation: "compact",
            maximumFractionDigits: 0,
          }),
    ],
  ] as const;

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase">
            {t("label")}
          </p>
          <h3 className="type-v2-section-title text-v2-foreground">
            {data.name}
          </h3>
          <p className="type-v2-small break-words text-v2-muted-foreground">
            {t("subtitle", {
              industry: data.industry,
              domain: data.domain,
              checked: checkedToday(data)
                ? t("checkedToday")
                : t("checkedOn", { date: day(data.checkedAt) }),
            })}
          </p>
        </div>
        {data.status === "tracked" ? (
          <V2Tag tone="neutral" className="shrink-0">
            {t("openness", { score: data.openness })}
          </V2Tag>
        ) : (
          <V2Tag tone="outline" className="shrink-0">
            {t("dormant")}
          </V2Tag>
        )}
      </div>
      <dl className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        {facts.map(([key, value]) => (
          <div
            key={key}
            className="flex min-w-0 flex-col gap-0.5 rounded-xl bg-v2-subtle px-3 py-2.5"
          >
            <dt className="type-v2-small text-v2-muted-foreground">
              {t(`facts.${key}`)}
            </dt>
            <dd className="min-w-0 type-v2-body font-semibold break-words">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <HeadcountSparkline series={data.headcountSeries} />
      {data.status === "dormant" ? (
        <p className="type-v2-body text-v2-muted-foreground">
          {t("dormantNote", { date: day(data.dormantSince) })}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <h4 className="sr-only">{t("signals.heading")}</h4>
          {signals.length === 0 ? (
            <p className="type-v2-body text-v2-muted-foreground">
              {t("signals.none")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {signals.map((signal) => (
                <li
                  key={signal.id}
                  className="flex min-w-0 flex-col gap-0.5 border-b border-v2-border pb-2.5 last:border-b-0 last:pb-0"
                >
                  <span className="type-v2-body font-semibold">
                    {t("signals.title", {
                      kind: t(`kinds.${signal.kind}`),
                      strength: t(`strengths.${signal.strength}`),
                    })}
                  </span>
                  <span className="type-v2-body break-words">
                    {signal.detail}
                  </span>
                  <span className="type-v2-small text-v2-muted-foreground">
                    {t("signals.meta", {
                      source: t(`sources.${signal.source}`),
                      date: day(signal.recordedAt),
                      fades:
                        signal.fadesAt === null
                          ? t("signals.whileTrue")
                          : day(signal.fadesAt),
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </V2ChatCard>
  );
}
