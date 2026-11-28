import { useId } from "react";
import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { ComparedCandidates } from "./schema";

const statusTone = {
  met: "positive",
  unclear: "outline",
  notMet: "warning",
} as const;

/** One column per candidate and one row per must-have, a status word in every cell. */
export function ComparisonTable({
  data,
}: Readonly<{ data: ComparedCandidates }>) {
  const t = useTranslations("V2.Chat.parts.candidateComparison");
  const headingId = useId();

  return (
    <V2ChatCard
      role="group"
      aria-label={t("label")}
      className="relative gap-0 overflow-hidden p-0"
    >
      <V2ChatCardHeading id={headingId} className="sr-only">
        {t("title", { role: v2ChatRoleLabel(data.roleId) })}
      </V2ChatCardHeading>
      <div
        role="region"
        tabIndex={0}
        aria-labelledby={headingId}
        className="relative overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
      >
        <table className="w-full border-collapse text-start type-v2-small">
          <thead className="bg-v2-table-header">
            <tr>
              <th
                scope="col"
                className="min-w-36 px-4 py-3 text-start type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase"
              >
                {t("mustHave")}
              </th>
              {data.candidates.map((candidate) => (
                <th
                  key={candidate.id}
                  scope="col"
                  className="min-w-40 px-4 py-3 text-start align-top"
                >
                  <span className="block font-semibold text-v2-foreground">
                    {candidate.name}
                  </span>
                  <span className="block font-normal text-v2-muted-foreground">
                    {t("candidateMeta", {
                      verdict: t(`verdict.${candidate.verdict}`),
                      company: candidate.company,
                    })}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.mustHave} className="border-t border-v2-border">
                <th
                  scope="row"
                  className="min-w-36 px-4 py-3 text-start align-top font-medium text-v2-foreground"
                >
                  {row.mustHave}
                </th>
                {row.cells.map((cell, index) => (
                  <td
                    key={data.candidates[index]?.id ?? index}
                    className="min-w-40 px-4 py-3 align-top"
                  >
                    <div className="flex flex-col items-start gap-1.5">
                      <V2Tag tone={statusTone[cell.status]}>
                        {t(`status.${cell.status}`)}
                      </V2Tag>
                      <span className="text-v2-muted-foreground italic">
                        {cell.evidence === "note"
                          ? cell.quote
                          : t("quoted", { quote: cell.quote })}
                      </span>
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </V2ChatCard>
  );
}
