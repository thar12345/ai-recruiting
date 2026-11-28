import { useTranslations } from "next-intl";

import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "@/features/v2/kit/v2-table-card";
import { sampleAccount } from "@/features/v2/sample-data/shared";

import { sortRuns } from "../database-model";
import { databaseQueries } from "../database-queries";
import type { SampleDatabase } from "../../sample-data/database";
import { useDatabaseFormat } from "../use-database-format";
import { ViewerCard } from "./viewer-card";

const columns = [
  "started",
  "trigger",
  "companies",
  "newsTasks",
  "signals",
  "added",
  "spend",
  "result",
] as const;

/** Every refresh, scheduled or manual, against the one daily spend cap. */
export function RefreshRunsTable({
  dataset,
}: Readonly<{ dataset: SampleDatabase }>) {
  const t = useTranslations("V2.Database.runs");
  const tables = useTranslations("V2.Database.tables");
  const display = useDatabaseFormat();
  const runs = sortRuns(dataset.runs);

  return (
    <ViewerCard
      title={tables("runs")}
      count={runs.length}
      description={t("description", {
        cap: display.wholeDollars(dataset.dailyCapCents),
      })}
      query={databaseQueries.runs}
    >
      <V2Table className="min-w-250">
        <V2TableHeader>
          <tr>
            {columns.map((column) => (
              <V2TableHead key={column}>{t(`columns.${column}`)}</V2TableHead>
            ))}
          </tr>
        </V2TableHeader>
        <V2TableBody>
          {runs.map((run) => (
            <V2TableRow key={run.id}>
              <V2TableCell className="font-semibold">
                {run.startedAt === null
                  ? t("startedJustNow", { date: display.date(dataset.today) })
                  : t("started", {
                      date: display.date(run.startedAt),
                      time: display.time(run.startedAt),
                    })}
              </V2TableCell>
              <V2TableCell>
                {run.trigger === "manual"
                  ? t("manual", { name: sampleAccount.name })
                  : t("scheduled")}
              </V2TableCell>
              <V2TableCell className="tabular-nums">
                {run.companies}
              </V2TableCell>
              <V2TableCell className="tabular-nums">
                {run.newsTasks}
              </V2TableCell>
              <V2TableCell className="tabular-nums">
                {t("signals", {
                  gained: run.signalsGained,
                  lost: run.signalsLost,
                })}
              </V2TableCell>
              <V2TableCell className="tabular-nums">{run.added}</V2TableCell>
              <V2TableCell className="tabular-nums">
                {display.money(run.spendCents)}
              </V2TableCell>
              <V2TableCell>
                {run.result.kind === "completed"
                  ? t("completed", { minutes: run.result.minutes })
                  : t("stoppedAtCap")}
              </V2TableCell>
            </V2TableRow>
          ))}
        </V2TableBody>
      </V2Table>
    </ViewerCard>
  );
}
