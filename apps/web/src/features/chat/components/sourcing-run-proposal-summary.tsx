import { useTranslations } from "next-intl";

import { ChatLink } from "@/features/chat/components/chat-link";
import type { SourcingRunProposalModel } from "@/features/chat/tool-result-view-model";

/**
 * What confirming would start: the Role, which saved search, and the most it
 * can spend. It is drawn from the proposal itself, so the card says exactly
 * what the confirmation is bound to.
 */
export function SourcingRunProposalSummary({
  model,
}: Readonly<{ model: SourcingRunProposalModel }>) {
  const t = useTranslations("Product.Chat.proposal.sourcingRun");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="type-body text-muted-foreground">{t("title")}</p>
      <div className="flex min-w-0 flex-col gap-1">
        <ChatLink
          className="w-fit type-reading font-semibold break-words text-primary"
          href={model.roleHref}
        >
          {model.roleTitle}
        </ChatLink>
        <p className="type-body break-words text-muted-foreground">
          {t("company", { company: model.companyName })}
        </p>
      </div>
      <ul aria-label={t("factsLabel")} className="flex flex-col gap-1">
        <li className="type-reading break-words">
          {model.threadTitle === null
            ? t("searchUntitled", { number: model.threadNumber })
            : t("search", {
                number: model.threadNumber,
                title: model.threadTitle,
              })}
        </li>
        <li className="type-reading">
          {t("version", { version: model.versionNumber })}
        </li>
        <li className="type-reading">
          {t("spend", { cap: model.costCapUsd })}
        </li>
        <li className="type-reading">
          {t("matches", { count: model.requestedMatchCount })}
        </li>
      </ul>
    </div>
  );
}
