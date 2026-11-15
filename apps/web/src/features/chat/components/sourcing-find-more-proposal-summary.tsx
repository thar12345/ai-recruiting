import { useTranslations } from "next-intl";

import { ChatLink } from "@/features/chat/components/chat-link";
import type { SourcingFindMoreProposalModel } from "@/features/chat/tool-result-view-model";

/**
 * What confirming Find more would start: the run it continues, with its counts,
 * what the new run keeps of it, and the most it can spend. It is drawn from the
 * proposal itself, so the card says exactly what the confirmation is bound to.
 */
export function SourcingFindMoreProposalSummary({
  model,
}: Readonly<{ model: SourcingFindMoreProposalModel }>) {
  const t = useTranslations("Product.Chat.toolResult.findMore");
  return (
    <div className="flex min-w-0 flex-col gap-2">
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
      <ul aria-label={t("factsLabel")} className="flex flex-col gap-1">
        <li className="type-body">
          {t("continues", { run: model.packNumber })}
        </li>
        <li className="type-body">
          {t("packCounts", {
            matches: model.matches,
            nearMisses: model.nearMisses,
            run: model.packNumber,
          })}
        </li>
        <li className="type-body">{t("carries", { run: model.packNumber })}</li>
        <li className="type-body">
          {t("brief", { version: model.briefVersionNumber })}
        </li>
        <li className="type-body">{t("spend", { cap: model.costCapUsd })}</li>
        <li className="type-body">
          {t("matches", { count: model.requestedMatchCount })}
        </li>
      </ul>
    </div>
  );
}
