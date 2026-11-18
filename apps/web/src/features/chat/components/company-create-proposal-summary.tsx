import { useTranslations } from "next-intl";

import type { CompanyCreateProposalModel } from "@/features/chat/tool-result-view-model";

/**
 * What confirming would create: the Company's name, the website its research
 * will read and the training-use answer it will record. It is drawn from the
 * proposal itself, so the card says exactly what the confirmation is bound to.
 * The domain is text, never a link: it was typed or looked up, not checked.
 */
export function CompanyCreateProposalSummary({
  model,
}: Readonly<{ model: CompanyCreateProposalModel }>) {
  const t = useTranslations("Product.Chat.toolResult.companyCreateProposal");
  const trainingUse = useTranslations(
    "Product.Company.dataUse.record.trainingUse.options",
  );
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="type-body text-muted-foreground">{t("title")}</p>
      <p className="type-reading font-semibold break-words">{model.name}</p>
      <ul aria-label={t("factsLabel")} className="flex flex-col gap-1">
        <li className="type-reading break-words">
          {model.primaryDomain === null
            ? t("noDomain")
            : t("domain", { domain: model.primaryDomain })}
        </li>
        <li className="type-reading">
          {t("trainingUse", {
            use: trainingUse(`${model.trainingUse}.label`),
          })}
        </li>
        <li className="type-reading">{t("research")}</li>
      </ul>
    </div>
  );
}
