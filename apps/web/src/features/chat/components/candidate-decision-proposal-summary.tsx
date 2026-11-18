import { useFormatter, useTranslations } from "next-intl";

import { ChatLink } from "@/features/chat/components/chat-link";
import type { CandidateDecisionProposalModel } from "@/features/chat/tool-result-view-model";

/**
 * What confirming would decide: the action and the one catalogue reason it
 * carries, the Role and the search run the candidates come from, how many people
 * are listed and how many were left out and why. The people themselves are the
 * card's item list, so each can be removed before the one confirmation. It is
 * drawn from the proposal itself, so the card says exactly what the
 * confirmation is bound to.
 */
export function CandidateDecisionProposalSummary({
  model,
}: Readonly<{ model: CandidateDecisionProposalModel }>) {
  const t = useTranslations("Product.Chat.proposal.candidateDecisions");
  const format = useFormatter();

  const reasons = format.list(
    model.reasonCodes.map((code) => t(`reasonCodes.${code}`)),
    { type: "conjunction" },
  );
  const leftOut = (
    [
      ["alreadyDecided", model.leftOut.alreadyDecided],
      ["suppressed", model.leftOut.suppressed],
      ["notReviewable", model.leftOut.notReviewable],
    ] as const
  )
    .filter(([, count]) => count > 0)
    .map(([part, count]) => t(`leftOutParts.${part}`, { count }));

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="type-body text-muted-foreground">
        {t(`title.${model.decision}`)}
      </p>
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
        <li className="type-reading">{t("reason", { reasons })}</li>
        <li className="type-reading">
          {t("pack", { number: model.runNumber })}
        </li>
        <li className="type-reading">
          {t("count", { count: model.itemCount })}
        </li>
        {leftOut.length === 0 ? null : (
          <li className="type-reading">
            {t("leftOut", {
              parts: format.list(leftOut, { type: "conjunction" }),
            })}
          </li>
        )}
      </ul>
      <p className="type-body text-muted-foreground">{t("note")}</p>
    </div>
  );
}
