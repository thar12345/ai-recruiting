import { useTranslations } from "next-intl";

import { Card } from "@/components/ui/card";
import type { SourcingRunVerdictsModel } from "@/features/chat/tool-result-view-model";

/**
 * How many of a run's judged Hidden people each requirement hid, by the
 * judge's verdict. Counts only: no person, no explanation. A requirement that
 * tests a protected attribute is counted in a note and never named.
 */
export function SourcingRunVerdictsCard({
  model,
}: Readonly<{ model: SourcingRunVerdictsModel }>) {
  const t = useTranslations("Product.Chat.toolResult.sourcingRunVerdicts");
  return (
    <Card className="min-w-0 px-3" size="sm">
      <div className="flex flex-col gap-0.5">
        <p className="type-label text-muted-foreground">{t("label")}</p>
        <p className="type-caption text-muted-foreground">
          {t("summary", {
            hidden: model.hiddenCount,
            run: model.runNumber,
          })}
        </p>
        {model.countsAreSample ? (
          <p className="type-caption text-muted-foreground">
            {t("sample", {
              counted: model.countedPeople,
              hidden: model.hiddenCount,
            })}
          </p>
        ) : null}
      </div>
      <ul
        aria-label={t("listLabel")}
        className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
      >
        {model.rows.map((row) => (
          <li className="flex min-w-0 flex-col gap-0.5 px-3 py-2" key={row.id}>
            <span className="type-body font-medium break-words">
              {row.label}
            </span>
            <span className="type-caption break-words text-muted-foreground">
              {[
                t("notMet", { count: row.notMet }),
                t("partly", { count: row.partly }),
                t("notEnoughEvidence", { count: row.notEnoughEvidence }),
                t("met", { count: row.met }),
              ].join(" · ")}
            </span>
          </li>
        ))}
      </ul>
      {model.protectedRequirementCount > 0 ? (
        <p className="type-caption text-muted-foreground">
          {t("protected", { count: model.protectedRequirementCount })}
        </p>
      ) : null}
    </Card>
  );
}
