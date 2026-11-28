import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";

import { V2PillButton } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import { roleBrainCollapsedSectionCount, type RoleBrainData } from "./schema";

type RoleBrainSection = RoleBrainData["sections"][number];

function RoleBrainSectionBlock({
  section,
}: Readonly<{ section: RoleBrainSection }>) {
  const t = useTranslations("V2.Chat.parts.roleBrain");

  return (
    <div className="flex min-w-0 flex-col gap-2 border-t border-v2-border pt-3">
      <h4 className="type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase">
        {section.title}
      </h4>
      <ul className="flex flex-col gap-2">
        {section.items.map((item, index) => (
          <li
            key={`${index}-${item.text}`}
            className="relative flex min-w-0 flex-col"
          >
            <span className="type-v2-body break-words">{item.text}</span>
            <span className="type-v2-small break-words text-v2-muted-foreground italic">
              <span className="sr-only">{t("citation.label")} </span>
              {item.quote === undefined
                ? item.citation
                : t("citation.quoted", {
                    quote: item.quote,
                    source: item.citation,
                  })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RoleBrainPart({ data }: V2ChatPartProps<RoleBrainData>) {
  const t = useTranslations("V2.Chat.parts.roleBrain");
  const format = useFormatter();
  const [expanded, setExpanded] = useState(false);
  const moreId = useId();
  const shown = data.sections.slice(0, roleBrainCollapsedSectionCount);
  const more = data.sections.slice(roleBrainCollapsedSectionCount);

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="type-v2-label font-semibold tracking-table-heading text-v2-muted-foreground uppercase">
            {t("label")}
          </p>
          <V2ChatCardHeading>{v2ChatRoleLabel(data.roleId)}</V2ChatCardHeading>
        </div>
        <p className="type-v2-small text-v2-muted-foreground sm:text-end">
          {t("updated", {
            version: data.version,
            date: format.dateTime(data.updatedAt, "dayMonth"),
            via: data.updatedVia,
          })}
        </p>
      </div>
      {shown.map((section, index) => (
        <RoleBrainSectionBlock
          key={`${index}-${section.title}`}
          section={section}
        />
      ))}
      {more.length > 0 ? (
        <>
          <div
            id={moreId}
            hidden={!expanded}
            data-expanded={expanded}
            className="min-w-0 flex-col gap-3 data-[expanded=true]:flex"
          >
            {more.map((section, index) => (
              <RoleBrainSectionBlock
                key={`${index}-${section.title}`}
                section={section}
              />
            ))}
          </div>
          <V2PillButton
            variant="secondary"
            className="self-start"
            aria-expanded={expanded}
            aria-controls={moreId}
            onClick={() => setExpanded((open) => !open)}
          >
            {expanded
              ? t("showLess")
              : t("showAll", { count: data.sections.length })}
          </V2PillButton>
        </>
      ) : null}
    </V2ChatCard>
  );
}
