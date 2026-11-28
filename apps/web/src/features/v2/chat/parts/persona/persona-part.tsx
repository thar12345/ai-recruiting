import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import type { PersonaData } from "./schema";

export function PersonaPart({ data }: V2ChatPartProps<PersonaData>) {
  const t = useTranslations("V2.Chat.parts.persona");

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <V2ChatCardHeading>{data.name}</V2ChatCardHeading>
      <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 type-v2-small">
        {data.fields.map((field, index) => (
          <div key={`${index}-${field.label}`} className="contents">
            <dt className="text-v2-muted-foreground">{field.label}</dt>
            <dd>{field.value}</dd>
          </div>
        ))}
      </dl>
      {data.changes.length === 0 ? null : (
        <section className="flex flex-col gap-2 border-t border-v2-border pt-3">
          <h4 className="type-v2-body font-semibold">{t("changes")}</h4>
          <ul className="flex flex-col gap-1 type-v2-small">
            {data.changes.map((change, index) => (
              <li key={`${index}-${change.field}`}>
                {t("change", {
                  field: change.field,
                  before: change.before,
                  after: change.after,
                })}
              </li>
            ))}
          </ul>
        </section>
      )}
    </V2ChatCard>
  );
}
