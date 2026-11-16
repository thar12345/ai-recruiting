"use client";

import { useFormatter, useTranslations } from "next-intl";

import type { CandidateDecisionProposalModel } from "@/features/chat/tool-result-view-model";

/**
 * The words that name each person of a decision batch on the card's item list,
 * by the key the proposal gave them: who they are, which band they came from
 * and, for a near miss, what they are short on. They name the person for the
 * Remove and Restore buttons too, so a keyboard or screen reader user knows who
 * they are removing.
 */
export function useCandidateDecisionItemLabels(
  model: CandidateDecisionProposalModel | null,
): Readonly<Record<string, string>> | undefined {
  const t = useTranslations("Product.Chat.proposal.candidateDecisions");
  const format = useFormatter();
  if (model === null) return undefined;

  return Object.fromEntries(
    model.items.map((item) => {
      const name = item.fullName;
      const title = item.currentTitle;
      const company = item.currentCompanyName;
      const who =
        title !== null && company !== null
          ? t("who.full", { company, name, title })
          : title !== null
            ? t("who.titleOnly", { name, title })
            : company !== null
              ? t("who.companyOnly", { company, name })
              : t("who.nameOnly", { name });
      return [
        item.key,
        t("item", {
          band: t(`band.${item.band}`),
          hasShortOn: String(item.shortOn.length > 0),
          requirements: format.list(item.shortOn, { type: "conjunction" }),
          who,
        }),
      ];
    }),
  );
}
