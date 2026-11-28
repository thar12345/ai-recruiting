import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { CandidateComparisonData } from "./schema";

export function CandidateComparisonPart({
  data,
}: V2ChatPartProps<CandidateComparisonData>) {
  const t = useTranslations("V2.Chat.parts.candidateComparison");

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <V2ChatCardHeading>{t("label")}</V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {v2ChatRoleLabel(data.roleId)}
        </p>
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-96 border-collapse text-start type-v2-small">
          <thead>
            <tr>
              <th scope="col" className="p-2 text-start font-semibold">
                {t("mustHave")}
              </th>
              {data.candidates.map((candidate) => (
                <th
                  key={candidate.id}
                  scope="col"
                  className="p-2 text-start font-semibold"
                >
                  {candidate.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row, index) => (
              <tr
                key={`${index}-${row.mustHave}`}
                className="border-t border-v2-border"
              >
                <th
                  scope="row"
                  className="p-2 text-start align-top font-semibold"
                >
                  {row.mustHave}
                </th>
                {row.cells.map((cell, cellIndex) => (
                  <td key={cellIndex} className="p-2 align-top">
                    <span className="font-semibold">
                      {t(`status.${cell.status}`)}
                    </span>
                    <span className="block text-v2-muted-foreground">
                      {cell.quote}
                    </span>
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
