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

import type { DerivedCompany } from "../database-model";
import { databaseQueries } from "../database-queries";
import type { SampleDatabase } from "../../sample-data/database";
import { useDatabaseFormat } from "../use-database-format";
import { ViewerCard } from "./viewer-card";

/** The id of the detail section the selected company button controls. */
export const companyDetailId = "v2-database-company-detail";

const columns = [
  "company",
  "industry",
  "headcount",
  "change",
  "lastRound",
  "openness",
  "liveSignals",
  "status",
  "checked",
] as const;

/** Every tracked company. The company name opens its detail below the table. */
export function CompaniesTable({
  companies,
  dataset,
  onToggle,
  registerButton,
  selectedKey,
}: Readonly<{
  companies: readonly DerivedCompany[];
  dataset: SampleDatabase;
  onToggle: (key: DerivedCompany["key"]) => void;
  registerButton: (
    key: DerivedCompany["key"],
    element: HTMLButtonElement | null,
  ) => void;
  selectedKey: DerivedCompany["key"] | null;
}>) {
  const t = useTranslations("V2.Database.companies");
  const tables = useTranslations("V2.Database.tables");
  const kinds = useTranslations("V2.Database.kinds");
  const display = useDatabaseFormat();

  function statusTag(company: DerivedCompany) {
    if (company.trackingStatus === "dormant") {
      return <V2Tag tone="neutral">{t("status.dormant")}</V2Tag>;
    }

    return (
      <V2Tag tone="positive">
        {company.isNew ? t("status.new") : t("status.tracked")}
      </V2Tag>
    );
  }

  return (
    <ViewerCard
      title={tables("companies")}
      count={companies.length}
      description={t("description")}
      query={databaseQueries.companies}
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
          {companies.map((company) => (
            <V2TableRow
              key={company.key}
              data-selected={company.key === selectedKey}
              className="data-[selected=true]:bg-v2-subtle"
            >
              <V2TableCell>
                <button
                  ref={(element) => registerButton(company.key, element)}
                  type="button"
                  aria-expanded={company.key === selectedKey}
                  {...(company.key === selectedKey
                    ? { "aria-controls": companyDetailId }
                    : {})}
                  onClick={() => onToggle(company.key)}
                  className="min-h-8 cursor-pointer text-left font-semibold underline decoration-v2-input underline-offset-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
                >
                  {company.name}
                </button>
              </V2TableCell>
              <V2TableCell>{company.industry}</V2TableCell>
              <V2TableCell className="tabular-nums">
                {company.headcount}
              </V2TableCell>
              <V2TableCell className="tabular-nums">
                {display.percent(company.sixMonthChange)}
              </V2TableCell>
              <V2TableCell>{company.lastRound}</V2TableCell>
              <V2TableCell className="font-semibold tabular-nums">
                {company.openness}
              </V2TableCell>
              <V2TableCell>
                {company.liveSignals.length === 0
                  ? t("none")
                  : company.liveSignals
                      .map((signal) => kinds(signal.kind))
                      .join(", ")}
              </V2TableCell>
              <V2TableCell>{statusTag(company)}</V2TableCell>
              <V2TableCell className="text-v2-muted-foreground">
                {display.isToday(company.checkedOn, dataset.today)
                  ? t("checkedToday")
                  : display.date(company.checkedOn)}
              </V2TableCell>
            </V2TableRow>
          ))}
        </V2TableBody>
      </V2Table>
    </ViewerCard>
  );
}
