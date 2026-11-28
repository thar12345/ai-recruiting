import { useFormatter, useTranslations } from "next-intl";

import type { TalentCompanyData } from "./schema";

const viewWidth = 240;
const viewHeight = 60;
const barFloor = 0.15;

/** A bar's height as a fraction: lowest month at the floor, highest at full. */
function barFraction(value: number, low: number, high: number): number {
  if (high === low) return 0.5;

  return barFloor + ((value - low) / (high - low)) * (1 - barFloor);
}

/**
 * Twelve months of headcount as bars. It shows the trend; the figures are in
 * the table for screen readers, so the drawing is hidden from them.
 */
export function HeadcountSparkline({
  series,
}: Readonly<{ series: TalentCompanyData["headcountSeries"] }>) {
  const t = useTranslations("V2.Chat.parts.talentCompany.chart");
  const format = useFormatter();
  const values = series.map((point) => point.headcount);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const slot = viewWidth / Math.max(series.length, 1);

  return (
    <figure className="relative m-0 flex min-w-0 flex-col gap-2 rounded-xl border border-v2-border p-3">
      <figcaption className="type-v2-small text-v2-muted-foreground">
        {t("title")}
      </figcaption>
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox={`0 0 ${viewWidth} ${viewHeight}`}
        preserveAspectRatio="none"
        className="h-14 w-full"
      >
        {series.map((point, index) => {
          const height = barFraction(point.headcount, low, high) * viewHeight;

          return (
            <rect
              key={point.month}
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
      <table className="sr-only">
        <caption>{t("tableCaption")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("month")}</th>
            <th scope="col">{t("headcount")}</th>
          </tr>
        </thead>
        <tbody>
          {series.map((point) => (
            <tr key={point.month}>
              <td>
                {format.dateTime(new Date(point.month), {
                  month: "short",
                  year: "numeric",
                })}
              </td>
              <td>{point.headcount}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
