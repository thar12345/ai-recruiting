import { useTranslations } from "next-intl";

import { ChatLink } from "@/features/chat/components/chat-link";
import {
  briefItemMessageKey,
  useSourcingBriefSummary,
} from "@/features/chat/sourcing-brief-summary";
import type { SourcingSearchProposalModel } from "@/features/chat/tool-result-view-model";

/** A short list is shown open; a long one folds away behind its count. */
const openSearchesUpTo = 3;

/**
 * What confirming would start: the Role, what the search requires (the brief's
 * own words), the web searches it will run and the most it can spend. It is
 * drawn from the proposal itself, so the card says exactly what the
 * confirmation is bound to. The searches fold into a native disclosure, which
 * the keyboard and a screen reader already operate.
 */
export function SourcingSearchProposalSummary({
  model,
}: Readonly<{ model: SourcingSearchProposalModel }>) {
  const t = useTranslations("Product.Chat.proposal.sourcingSearch");
  const brief = useTranslations("Product.Chat.sourcingBrief");
  const summarise = useSourcingBriefSummary();

  const rows = model.rowKeys.flatMap((key) => {
    const line = summarise(
      key,
      model.briefAnswers,
      key === "target_companies" || key === "excluded_companies"
        ? model.companyTotals[key]
        : undefined,
    );
    return line === null ? [] : [{ key, line }];
  });

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="type-label text-muted-foreground">{t("title")}</p>
      <div className="flex min-w-0 flex-col gap-1">
        <ChatLink
          className="w-fit type-card-title font-semibold break-words text-primary"
          href={model.roleHref}
        >
          {model.roleTitle}
        </ChatLink>
        <p className="type-caption break-words text-muted-foreground">
          {t("company", { company: model.companyName })}
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <p className="type-label text-muted-foreground">
          {t("requirements", { version: model.briefVersionNumber })}
        </p>
        <ul
          aria-label={t("requirementsLabel")}
          className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
        >
          {rows.map(({ key, line }) => (
            <li className="flex min-w-0 flex-col gap-0.5 px-3 py-2" key={key}>
              <span className="type-body font-medium">
                {brief(`item.${briefItemMessageKey[key]}`)}
              </span>
              <span className="type-caption break-words text-foreground">
                {line}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <details
        className="flex min-w-0 flex-col gap-1.5"
        open={model.searches.length <= openSearchesUpTo}
      >
        <summary className="w-fit cursor-pointer type-body font-medium">
          {t("searches", { count: model.searches.length })}
        </summary>
        <ol
          aria-label={t("searchesLabel")}
          className="flex list-decimal flex-col gap-1 pl-5"
        >
          {model.searches.map((search, index) => (
            <li className="type-caption break-words" key={index}>
              {t("search", {
                query: search.query,
                results: search.numResults,
              })}
            </li>
          ))}
        </ol>
      </details>
      <ul aria-label={t("factsLabel")} className="flex flex-col gap-1">
        <li className="type-body">{t("spend", { cap: model.costCapUsd })}</li>
        <li className="type-body">
          {t("matches", { count: model.requestedMatchCount })}
        </li>
      </ul>
    </div>
  );
}
