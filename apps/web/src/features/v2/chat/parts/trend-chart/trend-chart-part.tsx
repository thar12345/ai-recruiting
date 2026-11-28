import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import type { TrendChartData } from "./schema";

export function TrendChartPart({ data }: V2ChatPartProps<TrendChartData>) {
  const t = useTranslations("V2.Chat.parts.trendChart");

  return (
    <V2ChatCard>
      <V2ChatCardHeading>{data.title}</V2ChatCardHeading>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-64 border-collapse type-v2-small">
          <caption className="sr-only">{t("label")}</caption>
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
              <tr key={`${row}-${label}`} className="border-t border-v2-border">
                <th scope="row" className="p-2 text-start font-normal">
                  {label}
                </th>
                {data.series.map((series) => {
                  const value = series.values[row];

                  return (
                    <td key={series.label} className="p-2">
                      {value === null || value === undefined
                        ? t("noFigure")
                        : t(`value.${data.unit}`, { value })}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </V2ChatCard>
  );
}
