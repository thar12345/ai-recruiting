import { useTranslations } from "next-intl";

import { CompanyIdentity } from "@/features/chat/components/company-card";
import type { CompanyListModel } from "@/features/chat/tool-result-view-model";

export function CompanyListCard({
  model,
}: Readonly<{ model: CompanyListModel }>) {
  const t = useTranslations("Product.Chat.toolResult.companyList");
  return (
    <ul
      aria-label={t("label")}
      className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card px-3"
    >
      {model.companies.map((company) => (
        <li className="min-w-0 py-2.5" key={company.companyId}>
          <CompanyIdentity model={company} />
        </li>
      ))}
    </ul>
  );
}
