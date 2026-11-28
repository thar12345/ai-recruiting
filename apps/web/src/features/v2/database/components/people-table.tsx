import { useTranslations } from "next-intl";

import { V2Tag } from "@/features/v2/kit/v2-tag";
import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "@/features/v2/kit/v2-table-card";

import { companyName } from "../database-model";
import { databaseQueries } from "../database-queries";
import type { SampleDatabase } from "../../sample-data/database";
import { useDatabaseFormat } from "../use-database-format";
import { ViewerCard } from "./viewer-card";

const columns = [
  "name",
  "title",
  "company",
  "location",
  "source",
  "firstFound",
  "foundFor",
  "stage",
] as const;

/**
 * Everyone our searches found at a tracked company. People carry no signal
 * and no openness: a refresh only ever changes companies.
 */
export function PeopleTable({
  dataset,
}: Readonly<{ dataset: SampleDatabase }>) {
  const t = useTranslations("V2.Database.people");
  const tables = useTranslations("V2.Database.tables");
  const display = useDatabaseFormat();

  return (
    <ViewerCard
      title={tables("people")}
      count={dataset.people.length}
      description={t("description")}
      query={databaseQueries.people}
      extra={
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 type-v2-small text-v2-muted-foreground">
          <V2Tag tone="warning">{t("noSignalsTag")}</V2Tag>
          {t("noSignalsNote")}
        </p>
      }
    >
      <V2Table className="min-w-270">
        <V2TableHeader>
          <tr>
            {columns.map((column) => (
              <V2TableHead key={column}>{t(`columns.${column}`)}</V2TableHead>
            ))}
          </tr>
        </V2TableHeader>
        <V2TableBody>
          {dataset.people.map((person) => (
            <V2TableRow key={person.id}>
              <V2TableCell className="font-semibold">{person.name}</V2TableCell>
              <V2TableCell>{person.title}</V2TableCell>
              <V2TableCell>
                {companyName(dataset, person.companyKey)}
              </V2TableCell>
              <V2TableCell>{person.location}</V2TableCell>
              <V2TableCell className="text-v2-muted-foreground">
                {t(`profileSources.${person.profileSource}`)}
              </V2TableCell>
              <V2TableCell>{display.date(person.firstFoundOn)}</V2TableCell>
              <V2TableCell>{person.foundFor}</V2TableCell>
              <V2TableCell>{t(`stages.${person.furthestStage}`)}</V2TableCell>
            </V2TableRow>
          ))}
        </V2TableBody>
      </V2Table>
    </ViewerCard>
  );
}
