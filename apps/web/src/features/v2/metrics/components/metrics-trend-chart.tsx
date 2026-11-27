"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useRef, useState, type KeyboardEvent } from "react";

import { V2Card } from "@/features/v2/kit/v2-card";
import { cn } from "@/lib/utils";

import { tooltipAlign } from "../metrics-figures";
import { MetricsChartTable } from "./metrics-chart-table";
import {
  MetricsUnavailableNote,
  MetricsUnavailableValue,
} from "./metrics-unavailable";

export type TrendSeries = Readonly<{
  key: string;
  label: string;
  tone: "one" | "two";
  /** A second cue besides colour: circles for one series, squares for another. */
  shape: "circle" | "square";
  values: readonly (number | null)[];
  unavailable: boolean;
}>;

type TextContext = "short" | "table";

const strokeClassNames = {
  one: "stroke-v2-chart-1",
  two: "stroke-v2-chart-2",
} as const;

const fillClassNames = {
  one: "bg-v2-chart-1",
  two: "bg-v2-chart-2",
} as const;

const tooltipAlignClassNames = {
  start: "translate-x-0",
  center: "-translate-x-1/2",
  end: "-translate-x-full",
} as const;

const tickFractions = [0, 0.25, 0.5, 0.75, 1] as const;

/** The plot keeps 8% free above the top gridline for the tooltip's arrow room. */
function yOf(value: number, max: number): number {
  return 8 + (1 - value / max) * 92;
}

function xOf(index: number, count: number): number {
  return ((index + 0.5) * 100) / count;
}

function pathOf(values: readonly (number | null)[], max: number): string {
  let path = "";
  let penDown = false;

  values.forEach((value, index) => {
    if (value === null) {
      penDown = false;

      return;
    }
    const point = `${xOf(index, values.length).toFixed(2)} ${yOf(value, max).toFixed(2)}`;
    path += `${penDown ? " L " : " M "}${point}`;
    penDown = true;
  });

  return path.trim();
}

function gridlineClassName(fraction: number): string {
  return cn(
    "absolute inset-x-0 h-px",
    fraction === 0 ? "bg-v2-input" : "bg-v2-border",
  );
}

function barClassName(
  value: number | null,
  highlighted: boolean,
  tone: TrendSeries["tone"],
): string {
  return cn(
    "w-full max-w-7 rounded-t-[4px]",
    value === null || value === 0 ? "" : "min-h-0.5",
    highlighted ? "bg-v2-accent" : fillClassNames[tone],
  );
}

function markerClassName(entry: TrendSeries, highlighted: boolean): string {
  return cn(
    "absolute -translate-x-1/2 -translate-y-1/2 ring-2 ring-v2-surface",
    highlighted ? "size-3" : "size-2",
    entry.shape === "circle" ? "rounded-full" : "rounded-[2px]",
    fillClassNames[entry.tone],
  );
}

function axisLabelClassName(
  index: number,
  count: number,
  step: number,
): string {
  return cn(
    "flex min-w-0 flex-1 justify-center type-v2-label whitespace-nowrap text-v2-muted-foreground",
    index % step === 0 || index === count - 1 ? "" : "invisible",
    count > 8 && index % 4 !== 0 ? "max-sm:invisible" : "",
  );
}

function Swatch({
  active = false,
  series,
}: Readonly<{ active?: boolean; series: TrendSeries }>) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block shrink-0",
        active ? "size-3" : "size-2",
        series.shape === "circle" ? "rounded-full" : "rounded-[2px]",
        fillClassNames[series.tone],
      )}
    />
  );
}

/**
 * One chart over time, drawn by hand: a stretched SVG for the lines and
 * absolutely positioned markup for everything that must keep its shape. The
 * periods are one tab stop, moved with the arrow keys, and the table below is
 * the text equivalent of the drawing.
 */
export function MetricsTrendChart({
  axisLabel,
  describe,
  firstHeader,
  kind,
  labels,
  max,
  note,
  series,
  subtitle,
  title,
  unavailable,
}: Readonly<{
  axisLabel: (value: number) => string;
  describe: (
    seriesIndex: number,
    pointIndex: number,
    context: TextContext,
  ) => string;
  firstHeader: string;
  kind: "line" | "bar";
  labels: readonly string[];
  max: number;
  note?: string;
  series: readonly TrendSeries[];
  subtitle: string;
  title: string;
  unavailable: boolean;
}>) {
  const t = useTranslations("V2.Metrics.trend");
  const unavailableText = useTranslations("V2.Metrics.unavailable");
  const format = useFormatter();
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [stop, setStop] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const count = labels.length;

  if (unavailable) {
    return (
      <V2Card className="min-w-0 p-5">
        <figure className="flex flex-col gap-2">
          <figcaption className="flex flex-col gap-1">
            <h3 className="text-base font-semibold">{title}</h3>
            <span className="type-v2-small text-v2-muted-foreground">
              {subtitle}
            </span>
          </figcaption>
          <p className="type-v2-section-title">
            <MetricsUnavailableValue />
          </p>
          <MetricsUnavailableNote className="type-v2-small text-v2-muted-foreground" />
        </figure>
      </V2Card>
    );
  }

  function cellText(
    seriesIndex: number,
    pointIndex: number,
    context: TextContext,
  ): string {
    const entry = series[seriesIndex];
    if (entry === undefined) return "";
    if (entry.unavailable) return unavailableText("value");
    if (entry.values[pointIndex] === null) {
      return context === "table" ? t("tooFew") : t("tooFewShort");
    }

    return describe(seriesIndex, pointIndex, context);
  }

  function moveTo(index: number) {
    buttons.current[index]?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const targets: Record<string, number> = {
      ArrowLeft: Math.max(0, index - 1),
      ArrowRight: Math.min(count - 1, index + 1),
      Home: 0,
      End: count - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    moveTo(target);
  }

  const barTone = series[0]?.tone ?? "one";
  const hovered = active;
  const alignment = hovered === null ? "center" : tooltipAlign(hovered, count);
  const step = count > 8 ? 2 : 1;

  return (
    <V2Card className="min-w-0 p-5">
      <figure className="flex flex-col gap-3">
        <figcaption className="flex flex-col gap-1.5">
          <h3 className="text-base font-semibold">{title}</h3>
          <span className="type-v2-small text-v2-muted-foreground">
            {subtitle}
          </span>
          {series.length > 1 ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 type-v2-small">
              {series.map((entry) => (
                <li key={entry.key} className="flex items-center gap-1.5">
                  <Swatch series={entry} />
                  <span>
                    {entry.unavailable
                      ? unavailableText("legend", { label: entry.label })
                      : entry.label}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </figcaption>
        <div className="flex gap-2">
          <div aria-hidden="true" className="relative h-48 w-12 shrink-0">
            {tickFractions.map((fraction) => (
              <span
                key={fraction}
                className="absolute right-0 -translate-y-1/2 type-v2-label whitespace-nowrap text-v2-muted-foreground"
                style={{ top: `${yOf(max * fraction, max)}%` }}
              >
                {axisLabel(max * fraction)}
              </span>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <div className="relative h-48">
              {tickFractions.map((fraction) => (
                <div
                  key={fraction}
                  aria-hidden="true"
                  className={gridlineClassName(fraction)}
                  style={{ top: `${yOf(max * fraction, max)}%` }}
                />
              ))}
              {kind === "line" && hovered !== null ? (
                <div
                  aria-hidden="true"
                  className="absolute top-[8%] bottom-0 w-px bg-v2-input"
                  style={{ left: `${xOf(hovered, count)}%` }}
                />
              ) : null}
              {kind === "bar" ? (
                <div
                  aria-hidden="true"
                  className="absolute inset-x-0 top-[8%] bottom-0 flex items-end"
                >
                  {(series[0]?.values ?? []).map((value, index) => (
                    <div
                      key={labels[index] ?? index}
                      className="flex h-full flex-1 items-end justify-center px-px"
                    >
                      <div
                        className={barClassName(
                          value,
                          index === hovered,
                          barTone,
                        )}
                        style={{
                          height: `${value === null ? 0 : (value / max) * 100}%`,
                        }}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 h-full w-full overflow-visible"
                  >
                    {series.map((entry) =>
                      entry.unavailable ? null : (
                        <path
                          key={entry.key}
                          d={pathOf(entry.values, max)}
                          fill="none"
                          strokeWidth={2}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          vectorEffect="non-scaling-stroke"
                          className={strokeClassNames[entry.tone]}
                        />
                      ),
                    )}
                  </svg>
                  {series.flatMap((entry) =>
                    entry.unavailable
                      ? []
                      : entry.values.flatMap((value, index) =>
                          value === null
                            ? []
                            : [
                                <span
                                  key={`${entry.key}-${labels[index] ?? index}`}
                                  aria-hidden="true"
                                  className={markerClassName(
                                    entry,
                                    index === hovered,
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
              <div
                role="group"
                aria-label={title}
                className="absolute inset-0 flex"
              >
                {labels.map((label, index) => (
                  <button
                    key={label}
                    ref={(element) => {
                      buttons.current[index] = element;
                    }}
                    type="button"
                    tabIndex={index === stop ? 0 : -1}
                    aria-label={t("period", {
                      label,
                      values: format.list(
                        series.map(
                          (entry, seriesIndex) =>
                            `${entry.label} ${cellText(seriesIndex, index, "short")}`,
                        ),
                        { type: "unit" },
                      ),
                    })}
                    onMouseEnter={() => setActive(index)}
                    onMouseLeave={() => setActive(null)}
                    onFocus={() => {
                      setStop(index);
                      setActive(index);
                    }}
                    onBlur={() => setActive(null)}
                    onKeyDown={(event) => onKeyDown(event, index)}
                    className="h-full flex-1 cursor-crosshair focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
                  />
                ))}
              </div>
              {hovered === null ? null : (
                <div
                  aria-hidden="true"
                  data-slot="metrics-tooltip"
                  className={cn(
                    "pointer-events-none absolute -top-1.5 z-10 min-w-40 rounded-[0.625rem] bg-v2-foreground px-2.5 py-2 type-v2-small text-v2-surface",
                    tooltipAlignClassNames[alignment],
                  )}
                  style={{ left: `${xOf(hovered, count)}%` }}
                >
                  <div className="mb-1 font-semibold">{labels[hovered]}</div>
                  {series.map((entry, seriesIndex) => (
                    <div
                      key={entry.key}
                      className="flex items-center justify-between gap-3"
                    >
                      <span className="flex items-center gap-1.5">
                        <Swatch series={entry} />
                        {entry.label}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {cellText(seriesIndex, hovered, "short")}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div aria-hidden="true" className="flex">
              {labels.map((label, index) => (
                <span
                  key={label}
                  className={axisLabelClassName(index, count, step)}
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>
        {note === undefined ? null : (
          <p className="type-v2-small text-v2-muted-foreground">{note}</p>
        )}
        <MetricsChartTable
          title={title}
          firstHeader={firstHeader}
          columns={series.map((entry) => entry.label)}
          rows={labels.map((label, index) => ({
            label,
            cells: series.map((_, seriesIndex) =>
              cellText(seriesIndex, index, "table"),
            ),
          }))}
        />
      </figure>
    </V2Card>
  );
}
