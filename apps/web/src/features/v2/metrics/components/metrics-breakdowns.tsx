import { useTranslations } from "next-intl";

import { V2SectionCard } from "@/features/v2/kit/v2-section-card";

import {
  sampleMetricGroups,
  sampleMetricSignals,
  type SampleMetricsSummary,
  type SamplePair,
} from "../../sample-data/metrics";
import { describeRate, type MetricsAvailability } from "../metrics-figures";
import { useMetricsFormat } from "../use-metrics-format";
import {
  MetricsUnavailableNote,
  MetricsUnavailableValue,
} from "./metrics-unavailable";

type Row = Readonly<{ key: string; label: string; pair: SamplePair }>;

const signalLabelKeys = {
  layoffs: "layoffs",
  headcount_shrinking: "headcountShrinking",
  down_round: "downRound",
  leadership_exits: "leadershipExits",
  none: "none",
} as const;

function BreakdownRows({ rows }: Readonly<{ rows: readonly Row[] }>) {
  const t = useTranslations("V2.Metrics.breakdowns");
  const format = useMetricsFormat();

  return (
    <ul className="flex flex-col gap-2.5 px-5 pb-5">
      {rows.map((row) => {
        const rate = describeRate(row.pair.approved, row.pair.decided);

        return (
          <li
            key={row.key}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[8.5rem_minmax(0,1fr)_3.5rem_7rem]"
          >
            <span>{row.label}</span>
            <span
              aria-hidden="true"
              className="col-span-2 row-start-2 h-2.5 overflow-hidden rounded-full bg-v2-track sm:col-span-1 sm:col-start-2 sm:row-start-1"
            >
              <span
                className="block h-full rounded-full bg-v2-accent"
                style={{
                  width: `${rate.kind === "rate" ? rate.ratio * 100 : 0}%`,
                }}
              />
            </span>
            <span className="col-start-2 row-start-1 text-right font-semibold tabular-nums sm:col-start-3">
              {rate.kind === "rate" ? (
                format.percent(rate.ratio)
              ) : (
                <span aria-hidden="true">{t("noRate")}</span>
              )}
            </span>
            <span className="col-span-2 row-start-3 type-v2-small text-v2-muted-foreground sm:col-span-1 sm:col-start-4 sm:row-start-1">
              {rate.kind === "rate"
                ? t("detail", {
                    approved: row.pair.approved,
                    decided: row.pair.decided,
                  })
                : t("needed", {
                    decided: row.pair.decided,
                    needed: rate.needed,
                  })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Breakdown({
  available,
  note,
  rows,
  title,
}: Readonly<{
  available: boolean;
  note: string;
  rows: readonly Row[];
  title: string;
}>) {
  return (
    <V2SectionCard title={title} headingLevel={2}>
      {available ? (
        <>
          <p className="px-5 pb-3 type-v2-small text-v2-muted-foreground">
            {note}
          </p>
          <BreakdownRows rows={rows} />
        </>
      ) : (
        <div className="flex flex-col gap-1 px-5 pb-5">
          <p className="type-v2-section-title">
            <MetricsUnavailableValue />
          </p>
          <MetricsUnavailableNote className="type-v2-small text-v2-muted-foreground" />
        </div>
      )}
    </V2SectionCard>
  );
}

/** Approval rate split by verdict, company group, market signal and, for one role, cycle. */
export function MetricsBreakdowns({
  availability,
  summary,
}: Readonly<{
  availability: MetricsAvailability;
  summary: SampleMetricsSummary;
}>) {
  const t = useTranslations("V2.Metrics.breakdowns");
  const verdictRows: readonly Row[] = [
    { key: "strong", label: t("rows.strong"), pair: summary.verdict.strong },
    { key: "maybe", label: t("rows.maybe"), pair: summary.verdict.maybe },
  ];
  const groupRows = sampleMetricGroups.map((group) => ({
    key: group,
    label: t(`rows.${group}`),
    pair: summary.groups[group],
  }));
  const signalRows = sampleMetricSignals.map((signal) => ({
    key: signal,
    label: t(`rows.${signalLabelKeys[signal]}`),
    pair: summary.signals[signal],
  }));
  const cycleRows = summary.cycles.map((cycle) => ({
    key: String(cycle.number),
    label: t("rows.cycle", { number: cycle.number }),
    pair: cycle,
  }));
  const available = availability.review;

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">
      <Breakdown
        available={available}
        title={t("verdict.title")}
        note={t("verdict.note", {
          approved: summary.secondLookApproved,
          decided: summary.secondLookDecided,
        })}
        rows={verdictRows}
      />
      <Breakdown
        available={available}
        title={t("group.title")}
        note={t("group.note")}
        rows={groupRows}
      />
      <Breakdown
        available={available}
        title={t("signal.title")}
        note={t("signal.note")}
        rows={signalRows}
      />
      {cycleRows.length === 0 ? null : (
        <Breakdown
          available={available}
          title={t("cycle.title")}
          note={t("cycle.note")}
          rows={cycleRows}
        />
      )}
    </div>
  );
}
