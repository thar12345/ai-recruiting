import { useTranslations } from "next-intl";
import { useId } from "react";

import {
  V2Table,
  V2TableBody,
  V2TableCell,
  V2TableHead,
  V2TableHeader,
  V2TableRow,
} from "../../../kit/v2-table-card";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { TargetCompaniesData } from "./schema";

function statusOf(company: TargetCompaniesData["companies"][number]) {
  return company.state === "ranked" ? company.status : company.state;
}

export function TargetCompaniesPart({
  data,
}: V2ChatPartProps<TargetCompaniesData>) {
  const t = useTranslations("V2.Chat.parts.targetCompanies");
  const headingId = useId();

  return (
    <V2ChatCard className="relative gap-0 overflow-hidden p-0">
      <V2ChatCardHeading id={headingId} className="sr-only">
        {t("heading", { role: v2ChatRoleLabel(data.roleId) })}
      </V2ChatCardHeading>
      <div
        role="region"
        aria-labelledby={headingId}
        tabIndex={0}
        className="relative overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
      >
        <V2Table aria-label={t("label")} className="min-w-2xl">
          <V2TableHeader>
            <tr>
              <V2TableHead>
                <span aria-hidden="true">{t("columns.rankSymbol")}</span>
                <span className="sr-only">{t("columns.rank")}</span>
              </V2TableHead>
              <V2TableHead>{t("columns.company")}</V2TableHead>
              <V2TableHead>{t("columns.source")}</V2TableHead>
              <V2TableHead>{t("columns.why")}</V2TableHead>
              <V2TableHead>{t("columns.status")}</V2TableHead>
              <V2TableHead>{t("columns.openness")}</V2TableHead>
            </tr>
          </V2TableHeader>
          <V2TableBody>
            {data.companies.map((company) => (
              <V2TableRow
                key={company.name}
                data-state={company.state}
                className="data-[state=dropped]:text-v2-muted-foreground"
              >
                <V2TableCell className="tabular-nums">
                  {company.state === "ranked" ? (
                    company.rank
                  ) : (
                    <>
                      <span aria-hidden="true">{t("notRankedSymbol")}</span>
                      <span className="sr-only">{t("notRanked")}</span>
                    </>
                  )}
                </V2TableCell>
                <V2TableCell className="font-semibold whitespace-nowrap">
                  {company.name}
                </V2TableCell>
                <V2TableCell className="whitespace-nowrap">
                  {t(`source.${company.source}`)}
                </V2TableCell>
                <V2TableCell className="min-w-56">{company.why}</V2TableCell>
                <V2TableCell className="whitespace-nowrap">
                  {t(`status.${statusOf(company)}`)}
                </V2TableCell>
                <V2TableCell className="tabular-nums">
                  {company.openness}
                </V2TableCell>
              </V2TableRow>
            ))}
          </V2TableBody>
        </V2Table>
      </div>
    </V2ChatCard>
  );
}
