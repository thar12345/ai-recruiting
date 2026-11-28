import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatCompanyName } from "../shared-labels";
import type { CompanyCardData } from "./schema";

export function CompanyCardPart({ data }: V2ChatPartProps<CompanyCardData>) {
  const t = useTranslations("V2.Chat.parts.companyCard");
  const settingUp = data.brainItems.length === 0;

  return (
    <V2ChatCard dashed={settingUp} role="group" aria-label={t("label")}>
      <V2ChatCardHeading>{v2ChatCompanyName(data.companyId)}</V2ChatCardHeading>
      {settingUp ? (
        <p className="type-v2-body text-v2-muted-foreground">
          {t("settingUp")}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.brainItems.map((item, index) => (
            <li key={`${index}-${item.text}`} className="flex flex-col">
              <span className="type-v2-body">{item.text}</span>
              <span className="type-v2-small text-v2-muted-foreground">
                {t("source", { source: item.source })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </V2ChatCard>
  );
}
