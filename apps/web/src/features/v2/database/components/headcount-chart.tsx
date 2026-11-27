import { useTranslations } from "next-intl";

import { detailTableNames } from "../database-queries";
import { useDatabaseFormat } from "../use-database-format";

const viewWidth = 240;
const viewHeight = 90;
const barFloor = 0.15;

/** A bar's height as a fraction: lowest month at the floor, highest at full. */
export function barFraction(value: number, low: number, high: number): number {
  if (high === low) return 0.5;
  return barFloor + ((value - low) / (high - low)) * (1 - barFloor);
}

/**
 * Twelve months of headcount as bars, scaled from the lowest to the highest
 * month. It shows the trend, not a measured comparison: the exact range is in
 * the caption and every figure is in the table for screen readers.
 */
export function HeadcountChart({
  months,
  series,
}: Readonly<{ months: readonly string[]; series: readonly number[] }>) {
  const t = useTranslations("V2.Database.detail.chart");
  const display = useDatabaseFormat();
  const low = Math.min(...series);
  const high = Math.max(...series);
  const slot = viewWidth / Math.max(series.length, 1);
  const first = series[0] ?? 0;
  const last = series.at(-1) ?? 0;

  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2.5 rounded-[0.875rem] border border-v2-border p-4">
      <figcaption className="flex flex-col gap-0.5">
        <span className="flex flex-wrap justify-between gap-x-2">
          <span className="font-semibold">{t("title")}</span>
          <span className="text-v2-muted-foreground tabular-nums">
            {t("range", { first, last })}
          </span>
        </span>
        <span className="font-mono type-v2-small text-v2-muted-foreground">
          {detailTableNames.headcount}
        </span>
      </figcaption>
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox={`0 0 ${viewWidth} ${viewHeight}`}
        preserveAspectRatio="none"
        className="h-20 w-full"
      >
        {series.map((value, index) => {
          const height = barFraction(value, low, high) * viewHeight;

          return (
            <rect
              key={months[index] ?? index}
              data-latest={index === series.length - 1}
              x={index * slot + slot * 0.15}
              y={viewHeight - height}
              width={slot * 0.7}
              height={height}
              rx={1.5}
              className="fill-v2-chart-1/35 data-[latest=true]:fill-v2-chart-1"
            />
          );
        })}
      </svg>
      <div
        aria-hidden="true"
        className="flex type-v2-label text-v2-muted-foreground"
      >
        {months.map((month) => (
          <span key={month} className="flex-1 text-center">
            {display.month(month)}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{t("tableCaption")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("month")}</th>
            <th scope="col">{t("headcount")}</th>
          </tr>
        </thead>
        <tbody>
          {months.map((month, index) => (
            <tr key={month}>
              <td>{display.month(month)}</td>
              <td>{series[index]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
