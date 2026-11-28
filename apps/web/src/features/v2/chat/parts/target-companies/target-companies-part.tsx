import { useTranslations } from "next-intl";

import { V2Progress } from "../../../kit/v2-progress";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { TargetCompaniesData } from "./schema";

export function TargetCompaniesPart({
  data,
}: V2ChatPartProps<TargetCompaniesData>) {
  const t = useTranslations("V2.Chat.parts.targetCompanies");

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <V2ChatCardHeading>{t("label")}</V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {v2ChatRoleLabel(data.roleId)}
        </p>
      </div>
      <ul className="flex flex-col gap-3">
        {data.companies.map((company, index) => (
          <li
            key={`${index}-${company.name}`}
            className="flex flex-col gap-1 border-t border-v2-border pt-3 first:border-t-0 first:pt-0"
          >
            <span className="type-v2-body font-semibold">{company.name}</span>
            <p className="type-v2-small text-v2-muted-foreground">
              {company.why}
            </p>
            <p className="type-v2-small">
              {t("openness", { score: company.openness })}
            </p>
            <V2Progress
              label={t("opennessBar", { name: company.name })}
              value={company.openness}
              max={100}
            />
          </li>
        ))}
      </ul>
    </V2ChatCard>
  );
}
