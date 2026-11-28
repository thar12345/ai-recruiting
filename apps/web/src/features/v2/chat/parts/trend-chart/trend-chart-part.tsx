"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { minimumSample } from "@/features/v2/metrics/metrics-figures";
import { cn } from "@/lib/utils";

import { V2PillButton } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { axisMax, gridFractions, pathOf, xOf, yOf } from "./chart-geometry";
import type { TrendChartData } from "./schema";

const strokeClassNames = ["stroke-v2-chart-1", "stroke-v2-chart-2"] as const;
const fillClassNames = ["bg-v2-chart-1", "bg-v2-chart-2"] as const;

/** A second cue besides colour: circles for the first series, squares for the second. */
function markerShapeClassName(seriesIndex: number): string {
  return seriesIndex === 0 ? "rounded-full" : "rounded-[2px]";
}

/**
 * Past four periods every other label is hidden on a phone, and past eight on
 * every width. The counting starts from the last, which is always kept.
 */
function hiddenLabelClassName(index: number, count: number): string {
  const skipped = (count - 1 - index) % 2 !== 0;
  if (!skipped) return "";

  return cn(count > 8 ? "invisible" : count > 4 ? "max-sm:invisible" : "");
}

function LegendSwatch({ seriesIndex }: Readonly<{ seriesIndex: number }>) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center">
      <span className={cn("h-0.5 w-3", fillClassNames[seriesIndex])} />
      <span
        className={cn(
          "-ms-1.5 size-2.5 ring-2 ring-v2-surface",
          markerShapeClassName(seriesIndex),
          fillClassNames[seriesIndex],
        )}
      />
    </span>
  );
}

/**
 * One metric over periods: a line chart of one or two series, or a bar chart of
 * one, drawn by hand. The drawing is hidden from assistive technology; the
 * table below it is the text equivalent and is always in the page.
 */
export function TrendChartPart({ data }: V2ChatPartProps<TrendChartData>) {
  const t = useTranslations("V2.Chat.parts.trendChart");
  const format = useFormatter();
  const headingId = useId();
  const [showValues, setShowValues] = useState(false);
  const count = data.labels.length;
  const max = axisMax(data);
  const hasGap = data.series.some(({ values }) => values.includes(null));

  function valueText(value: number): string {
    return data.unit === "percent"
      ? format.number(value, { style: "percent", maximumFractionDigits: 0 })
      : format.number(value);
  }

  return (
    <V2ChatCard>
      <figure
        aria-labelledby={headingId}
        aria-roledescription={t("label")}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <V2ChatCardHeading id={headingId}>{data.title}</V2ChatCardHeading>
          {data.series.length > 1 ? (
            <ul
              aria-label={t("legend")}
              className="flex flex-wrap gap-x-4 gap-y-1 type-v2-small"
            >
              {data.series.map((series, index) => (
                <li key={series.label} className="flex items-center gap-1.5">
                  <LegendSwatch seriesIndex={index} />
                  <span>{series.label}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div aria-hidden="true" className="flex gap-2">
          <div className="relative h-44 w-10 shrink-0 sm:h-48">
            {gridFractions.map((fraction) => (
              <span
                key={fraction}
                className="absolute end-0 -translate-y-1/2 type-v2-label whitespace-nowrap text-v2-muted-foreground"
                style={{ top: `${yOf(max * fraction, max)}%` }}
              >
                {valueText(max * fraction)}
              </span>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="relative h-44 sm:h-48">
              {gridFractions.map((fraction) => (
                <div
                  key={fraction}
                  data-baseline={fraction === 0}
                  className="absolute inset-x-0 h-px bg-v2-border data-[baseline=true]:bg-v2-input"
                  style={{ top: `${yOf(max * fraction, max)}%` }}
                />
              ))}
              {data.chart === "bar" ? (
                <div className="absolute inset-x-0 top-[6%] bottom-0 flex items-end">
                  {(data.series[0]?.values ?? []).map((value, index) => (
                    <div
                      key={data.labels[index] ?? index}
                      className="flex h-full min-w-0 flex-1 items-end justify-center px-1"
                    >
                      {value === null ? null : (
                        <div
                          data-slot="trend-bar"
                          className="w-full max-w-12 rounded-t-[4px] bg-v2-chart-1"
                          style={{ height: `${(value / max) * 100}%` }}
                        />
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 h-full w-full overflow-visible"
                  >
                    {data.series.map((series, index) => (
                      <path
                        key={series.label}
                        d={pathOf(series.values, max)}
                        fill="none"
                        strokeWidth={2}
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                        className={strokeClassNames[index]}
                      />
                    ))}
                  </svg>
                  {data.series.flatMap((series, seriesIndex) =>
                    series.values.flatMap((value, index) =>
                      value === null
                        ? []
                        : [
                            <span
                              key={`${series.label}-${data.labels[index] ?? index}`}
                              data-slot="trend-marker"
                              className={cn(
                                "absolute size-2 -translate-x-1/2 -translate-y-1/2 ring-2 ring-v2-surface",
                                markerShapeClassName(seriesIndex),
                                fillClassNames[seriesIndex],
                              )}
                              style={{
                                left: `${xOf(index, count)}%`,
                                top: `${yOf(value, max)}%`,
                              }}
                            />,
                          ],
                    ),
                  )}
                </>
              )}
            </div>
            <div className="flex">
              {data.labels.map((label, index) => (
                <span
                  key={label}
                  className={cn(
                    "flex min-w-0 flex-1 justify-center type-v2-label whitespace-nowrap text-v2-muted-foreground",
                    hiddenLabelClassName(index, count),
                  )}
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>
        {hasGap && data.unit === "percent" ? (
          <p className="type-v2-small text-v2-muted-foreground">
            {t("gapNote", { minimum: minimumSample })}
          </p>
        ) : null}
        <div>
          <V2PillButton
            variant="secondary"
            size="compact"
            aria-pressed={showValues}
            className="min-h-10"
            onClick={() => setShowValues((shown) => !shown)}
          >
            {t("showValues")}
          </V2PillButton>
        </div>
        <div className="relative">
          <div
            data-state={showValues ? "shown" : "hidden"}
            tabIndex={showValues ? 0 : undefined}
            className="data-[state=hidden]:sr-only data-[state=shown]:overflow-x-auto data-[state=shown]:focus-visible:outline-2 data-[state=shown]:focus-visible:outline-offset-2 data-[state=shown]:focus-visible:outline-v2-accent"
          >
            <table className="w-full min-w-64 border-collapse type-v2-small">
              <caption className="sr-only">{data.title}</caption>
              <thead>
                <tr>
                  <th scope="col" className="p-2 text-start font-semibold">
                    {t("period")}
                  </th>
                  {data.series.map((series) => (
                    <th
                      key={series.label}
                      scope="col"
                      className="p-2 text-start font-semibold"
                    >
                      {series.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.labels.map((label, row) => (
                  <tr key={label} className="border-t border-v2-border">
                    <th scope="row" className="p-2 text-start font-normal">
                      {label}
                    </th>
                    {data.series.map((series) => {
                      const value = series.values[row];

                      return (
                        <td key={series.label} className="p-2">
                          {value === null || value === undefined
                            ? t("tooFew")
                            : valueText(value)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </figure>
    </V2ChatCard>
  );
}
