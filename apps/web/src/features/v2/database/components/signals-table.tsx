import { useTranslations } from "next-intl";

import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "@/features/v2/kit/v2-table-card";

import { companyName, sortSignals } from "../database-model";
import { databaseQueries } from "../database-queries";
import type { SampleDatabase } from "../../sample-data/database";
import { useDatabaseFormat } from "../use-database-format";
import { ViewerCard } from "./viewer-card";

const columns = [
  "company",
  "signal",
  "strength",
  "detail",
  "source",
  "recorded",
  "fades",
] as const;

/** Every live signal. A signal names a company and never a person. */
export function SignalsTable({
  dataset,
}: Readonly<{ dataset: SampleDatabase }>) {
  const t = useTranslations("V2.Database.signals");
  const tables = useTranslations("V2.Database.tables");
  const detail = useTranslations("V2.Database.detail");
  const kinds = useTranslations("V2.Database.kinds");
  const strengths = useTranslations("V2.Database.strengths");
  const sources = useTranslations("V2.Database.sources");
  const display = useDatabaseFormat();
  const signals = sortSignals(dataset);

  return (
    <ViewerCard
      title={tables("signals")}
      count={signals.length}
      description={t("description")}
      query={databaseQueries.signals}
    >
      <V2Table className="min-w-245">
        <V2TableHeader>
          <tr>
            {columns.map((column) => (
              <V2TableHead key={column}>{t(`columns.${column}`)}</V2TableHead>
            ))}
          </tr>
        </V2TableHeader>
        <V2TableBody>
          {signals.map((signal) => (
            <V2TableRow
              key={`${signal.companyKey}:${signal.kind}:${signal.occurredOn}`}
            >
              <V2TableCell className="font-semibold">
                {companyName(dataset, signal.companyKey)}
              </V2TableCell>
              <V2TableCell>{kinds(signal.kind)}</V2TableCell>
              <V2TableCell>{strengths(signal.strength)}</V2TableCell>
              <V2TableCell>{signal.detail}</V2TableCell>
              <V2TableCell className="text-v2-muted-foreground">
                {sources(signal.source)}
              </V2TableCell>
              <V2TableCell>{display.date(signal.occurredOn)}</V2TableCell>
              <V2TableCell>
                {signal.fadesOn === null
                  ? detail("whileTrue")
                  : display.date(signal.fadesOn)}
              </V2TableCell>
            </V2TableRow>
          ))}
        </V2TableBody>
      </V2Table>
    </ViewerCard>
  );
}
