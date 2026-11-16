import { useTranslations } from "next-intl";

import { Card } from "@/components/ui/card";
import type { CompanyLookupModel } from "@/features/chat/tool-result-view-model";

/**
 * The companies the agent's web search found, with the facts the provider gave,
 * so the Member can check what the agent will name in the brief or in a new
 * Company. The names, ids and domains come from the provider; the card draws
 * them as text and never as a link.
 */
export function CompanyLookupCard({
  model,
}: Readonly<{ model: CompanyLookupModel }>) {
  const t = useTranslations("Product.Chat.toolResult.companyLookup");
  return (
    <Card className="min-w-0 px-3" size="sm">
      <div className="flex flex-col gap-0.5">
        <p className="type-label text-muted-foreground">{t("label")}</p>
        <p className="type-caption break-words text-muted-foreground">
          {t("query", { query: model.query })}
        </p>
      </div>
      <ul
        aria-label={t("listLabel")}
        className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
      >
        {model.rows.map((row) => {
          const facts = [
            row.place,
            row.headcount === null
              ? null
              : t("headcount", { count: row.headcount }),
            row.foundedYear === null
              ? null
              : t("founded", { year: String(row.foundedYear) }),
            row.roundName === null
              ? null
              : t("round", { round: row.roundName }),
          ].filter((fact): fact is string => fact !== null);
          return (
            <li
              className="flex min-w-0 flex-col gap-0.5 px-3 py-2"
              key={row.providerCompanyId}
            >
              <span className="type-body font-medium break-words">
                {row.name}
              </span>
              {row.domain === null ? null : (
                <span className="type-caption break-words text-muted-foreground">
                  {t("domain", { domain: row.domain })}
                </span>
              )}
              {facts.length === 0 ? null : (
                <span className="type-caption break-words text-muted-foreground">
                  {facts.join(" · ")}
                </span>
              )}
              {row.description === null ? null : (
                <span className="type-caption break-words text-foreground">
                  {row.description}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {model.droppedCount > 0 ? (
        <p className="type-caption text-muted-foreground">
          {t("dropped", { count: model.droppedCount })}
        </p>
      ) : null}
    </Card>
  );
}
