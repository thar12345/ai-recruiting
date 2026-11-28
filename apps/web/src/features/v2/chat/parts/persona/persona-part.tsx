import { useTranslations } from "next-intl";
import { useId } from "react";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard } from "../chat-card";
import type { PersonaData } from "./schema";

/** One search persona: its fields, why it exists, and what the last version changed. */
export function PersonaPart({ data }: V2ChatPartProps<PersonaData>) {
  const t = useTranslations("V2.Chat.parts.persona");
  const labelId = useId();
  const nameId = useId();
  const { origin } = data;
  const originKey = data.version === 1 ? "written" : "rewritten";

  return (
    <V2ChatCard role="group" aria-labelledby={`${labelId} ${nameId}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p
            id={labelId}
            className="type-v2-label text-v2-muted-foreground uppercase"
          >
            {t("label")}
          </p>
          <h3
            id={nameId}
            className="type-v2-section-title break-words text-v2-foreground"
          >
            {data.name}
          </h3>
        </div>
        <V2Tag tone="positive">{t("version", { version: data.version })}</V2Tag>
      </div>
      <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-6 gap-y-2 type-v2-small">
        {data.fields.map((field) => (
          <div key={field.label} className="contents">
            <dt className="text-v2-muted-foreground">
              {t(`fields.${field.label}`)}
            </dt>
            <dd className="min-w-0 break-words">{field.value}</dd>
          </div>
        ))}
      </dl>
      <p className="rounded-lg bg-v2-subtle px-4 py-3 type-v2-small">
        {data.rationale}
      </p>
      {data.changes.length === 0 ? null : (
        <section className="flex flex-col gap-2 border-t border-v2-border pt-3">
          <h4 className="type-v2-body font-semibold">{t("changes")}</h4>
          <ul className="flex flex-col gap-1 type-v2-small">
            {data.changes.map((change) => (
              <li key={change.field} className="relative break-words">
                <strong>
                  {t("changeField", { field: t(`fields.${change.field}`) })}
                </strong>{" "}
                <span className="sr-only">{t("changeWas")}</span>{" "}
                <del className="text-v2-muted-foreground">{change.before}</del>{" "}
                <span aria-hidden="true">{t("changeArrow")}</span>{" "}
                <span className="sr-only">{t("changeNow")}</span>{" "}
                <ins className="no-underline">{change.after}</ins>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="type-v2-small text-v2-muted-foreground">
        {origin.roleBrainVersion === null
          ? t(`origin.${originKey}`, { cycle: origin.cycle })
          : t(`origin.${originKey}AfterBrain`, {
              cycle: origin.cycle,
              version: origin.roleBrainVersion,
            })}
      </p>
    </V2ChatCard>
  );
}
