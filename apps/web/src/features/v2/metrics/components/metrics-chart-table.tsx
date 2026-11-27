import { useTranslations } from "next-intl";

import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "@/features/v2/kit/v2-table-card";

/** A chart's values as a table: the full text equivalent of its drawing. */
export function MetricsChartTable({
  columns,
  firstHeader,
  rows,
  title,
}: Readonly<{
  columns: readonly string[];
  firstHeader: string;
  rows: readonly Readonly<{ label: string; cells: readonly string[] }>[];
  title: string;
}>) {
  const t = useTranslations("V2.Metrics.trend");

  return (
    <details className="group">
      <summary className="flex min-h-10 w-fit cursor-pointer items-center type-v2-small font-semibold text-v2-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent">
        {t("viewAsTable")}
      </summary>
      <div
        role="region"
        aria-label={title}
        tabIndex={0}
        className="mt-2 overflow-x-auto rounded-[0.625rem] border border-v2-border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
      >
        <V2Table className="type-v2-small">
          <caption className="sr-only">{title}</caption>
          <V2TableHeader>
            <V2TableRow className="border-t-0">
              <V2TableHead>{firstHeader}</V2TableHead>
              {columns.map((column) => (
                <V2TableHead key={column}>{column}</V2TableHead>
              ))}
            </V2TableRow>
          </V2TableHeader>
          <V2TableBody>
            {rows.map((row) => (
              <V2TableRow key={row.label}>
                <V2TableCell className="py-2 whitespace-nowrap">
                  {row.label}
                </V2TableCell>
                {row.cells.map((cell, index) => (
                  <V2TableCell
                    key={columns[index] ?? index}
                    className="py-2 whitespace-nowrap tabular-nums"
                  >
                    {cell}
                  </V2TableCell>
                ))}
              </V2TableRow>
            ))}
          </V2TableBody>
        </V2Table>
      </div>
    </details>
  );
}
