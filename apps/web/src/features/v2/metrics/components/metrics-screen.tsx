"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2FocusChips, type V2Focus } from "@/features/v2/kit/v2-focus-chips";
import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { V2Segmented } from "@/features/v2/kit/v2-segmented";

import { sampleCompanies, sampleRoles } from "../../sample-data/shared";
import { metricsAddress } from "../metrics-address";
import {
  availabilityOf,
  bucketUnit,
  niceMax,
  scopeRoles,
  summarise,
  trend,
  type MetricsState,
  type MetricsWindow,
} from "../metrics-figures";
import { useMetricsFormat } from "../use-metrics-format";
import { MetricsBreakdowns } from "./metrics-breakdowns";
import { MetricsKeyRates } from "./metrics-key-rates";
import { MetricsPipeline } from "./metrics-pipeline";
import { MetricsRoleTable } from "./metrics-role-table";
import { MetricsTrendChart } from "./metrics-trend-chart";

const windows = ["30", "90", "365", "all"] as const;
const windowMessageKeys = {
  "30": "d30",
  "90": "d90",
  "365": "d365",
  all: "all",
} as const;

/**
 * The Metrics screen. Every figure is derived from sample data held in the
 * browser: the window and the focus are client state, and nothing is read from
 * the backend.
 */
export function MetricsScreen({
  initialFocus,
  state,
}: Readonly<{ initialFocus: V2Focus; state: MetricsState }>) {
  const t = useTranslations("V2.Metrics");
  const trendT = useTranslations("V2.Metrics.trend");
  const chartsT = useTranslations("V2.Metrics.charts");
  const format = useMetricsFormat();
  const trendHeadingId = useId();
  const [timeWindow, setTimeWindow] = useState<MetricsWindow>("90");
  const [focus, setFocus] = useState<V2Focus>(initialFocus);

  function changeFocus(next: V2Focus) {
    setFocus(next);
    history.replaceState(null, "", metricsAddress(next, state));
  }

  const roleIds = scopeRoles(focus);
  const availability = availabilityOf(state);
  const unit = bucketUnit(timeWindow);

  const company = sampleCompanies.find((item) => item.id === focus.companyId);
  const role = sampleRoles.find((item) => item.id === focus.roleId);
  const scopeLabel =
    role !== undefined && company !== undefined
      ? t("scope.role", { role: role.title, company: company.name })
      : company !== undefined
        ? t("scope.company", { company: company.name })
        : t("scope.all");
  const windowLabel =
    timeWindow === "all"
      ? t("windowLabel.allTime")
      : t("windowLabel.last", {
          window: t(`window.${windowMessageKeys[timeWindow]}`),
        });

  const header = (
    <V2PageHeader
      title={t("title")}
      actions={
        <V2Segmented
          label={t("window.label")}
          value={timeWindow}
          onValueChange={setTimeWindow}
          options={windows.map((value) => ({
            value,
            label: t(`window.${windowMessageKeys[value]}`),
          }))}
        />
      }
    />
  );

  if (roleIds.length === 0) {
    return (
      <div className="flex flex-col gap-5">
        {header}
        <V2FocusChips value={focus} onValueChange={changeFocus} />
        <V2EmptyState title={t("empty")} />
      </div>
    );
  }

  const summary = summarise(roleIds, timeWindow);
  const points = trend(roleIds, timeWindow);
  const labels = points.map((point) => format.bucket(point.startMs, unit));
  const unitName = trendT(unit === "week" ? "unitWeek" : "unitMonth");
  const largestApproved = Math.max(1, ...points.map((point) => point.approved));
  const largestCost = Math.max(
    1,
    ...points.map((point) =>
      point.cost === null ? 0 : point.cost.cents / 100,
    ),
  );
  const firstHeader = trendT(unit === "week" ? "weekOf" : "month");
  const trendSubtitle = trendT(
    timeWindow === "30"
      ? "weekly30"
      : timeWindow === "90"
        ? "weekly90"
        : "monthly",
  );

  return (
    <div className="flex flex-col gap-5">
      {header}
      <V2FocusChips value={focus} onValueChange={changeFocus} />
      <MetricsKeyRates availability={availability} summary={summary} />
      <MetricsPipeline
        availability={availability}
        scopeLabel={scopeLabel}
        totals={summary}
        windowLabel={windowLabel}
      />
      <section
        aria-labelledby={trendHeadingId}
        className="flex flex-col gap-3.5"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id={trendHeadingId} className="type-v2-section-title">
            {trendT("title")}
          </h2>
          <span className="text-v2-muted-foreground">{trendSubtitle}</span>
        </div>
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <MetricsTrendChart
            title={chartsT("rates.title")}
            subtitle={chartsT("rates.subtitle", { unit: unitName })}
            note={chartsT("rates.note", { unit: unitName })}
            kind="line"
            labels={labels}
            max={100}
            firstHeader={firstHeader}
            unavailable={false}
            axisLabel={(value) => format.percent(value / 100)}
            series={[
              {
                key: "approvalRate",
                label: chartsT("series.approvalRate"),
                tone: "one",
                shape: "circle",
                unavailable: !availability.review,
                values: points.map((point) =>
                  point.approvalRate === null ? null : point.approvalRate * 100,
                ),
              },
              {
                key: "replyRate",
                label: chartsT("series.replyRate"),
                tone: "two",
                shape: "square",
                unavailable: !availability.outcome,
                values: points.map((point) =>
                  point.replyRate === null ? null : point.replyRate * 100,
                ),
              },
            ]}
            describe={(seriesIndex, pointIndex) => {
              const point = points[pointIndex];
              const value =
                seriesIndex === 0 ? point?.approvalRate : point?.replyRate;

              return format.percent(value ?? 0);
            }}
          />
          <MetricsTrendChart
            title={chartsT("approved.title")}
            subtitle={chartsT("approved.subtitle", { unit: unitName })}
            kind="bar"
            labels={labels}
            max={niceMax(largestApproved, 4)}
            firstHeader={firstHeader}
            unavailable={!availability.review}
            axisLabel={(value) => format.count(Math.round(value))}
            series={[
              {
                key: "approved",
                label: chartsT("series.approved"),
                tone: "one",
                shape: "square",
                unavailable: !availability.review,
                values: points.map((point) => point.approved),
              },
            ]}
            describe={(_, pointIndex) =>
              format.count(points[pointIndex]?.approved ?? 0)
            }
          />
          <MetricsTrendChart
            title={chartsT("cost.title")}
            subtitle={chartsT("cost.subtitle", { unit: unitName })}
            note={chartsT("cost.note")}
            kind="line"
            labels={labels}
            max={niceMax(largestCost, 4)}
            firstHeader={firstHeader}
            unavailable={!availability.outcome}
            axisLabel={(value) => format.moneyWhole(value * 100)}
            series={[
              {
                key: "costPerApproval",
                label: chartsT("series.costPerApproval"),
                tone: "one",
                shape: "circle",
                unavailable: !availability.outcome,
                values: points.map((point) =>
                  point.cost === null ? null : point.cost.cents / 100,
                ),
              },
            ]}
            describe={(_, pointIndex, context) => {
              const cost = points[pointIndex]?.cost;
              if (cost === null || cost === undefined) return "";
              const amount = format.money(cost.cents);

              return context === "table" && cost.fewApprovals
                ? trendT("fewApprovals", {
                    cost: amount,
                    approved: cost.approvals,
                  })
                : amount;
            }}
          />
        </div>
      </section>
      <MetricsBreakdowns availability={availability} summary={summary} />
      {roleIds.length > 1 ? (
        <MetricsRoleTable
          availability={availability}
          roleIds={roleIds}
          window={timeWindow}
          windowLabel={windowLabel}
        />
      ) : null}
    </div>
  );
}
