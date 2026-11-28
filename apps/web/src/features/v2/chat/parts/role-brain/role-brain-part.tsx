import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { RoleBrainData } from "./schema";

export function RoleBrainPart({ data }: V2ChatPartProps<RoleBrainData>) {
  const t = useTranslations("V2.Chat.parts.roleBrain");

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <V2ChatCardHeading>{t("label")}</V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {t("version", {
            role: v2ChatRoleLabel(data.roleId),
            version: data.version,
          })}
        </p>
      </div>
      {data.sections.map((section, index) => (
        <section
          key={`${index}-${section.title}`}
          className="flex flex-col gap-2 border-t border-v2-border pt-3 first:border-t-0 first:pt-0"
        >
          <h4 className="type-v2-body font-semibold">{section.title}</h4>
          <ul className="flex flex-col gap-2">
            {section.items.map((item, itemIndex) => (
              <li key={`${itemIndex}-${item.text}`} className="flex flex-col">
                <span className="type-v2-body">{item.text}</span>
                <span className="type-v2-small text-v2-muted-foreground">
                  {t("citation", { citation: item.citation })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </V2ChatCard>
  );
}
