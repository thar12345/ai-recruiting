import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { OutreachSequenceData } from "./schema";

export function OutreachSequencePart({
  data,
}: V2ChatPartProps<OutreachSequenceData>) {
  const t = useTranslations("V2.Chat.parts.outreachSequence");

  return (
    <V2ChatCard>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5">
          <V2ChatCardHeading>{t("label")}</V2ChatCardHeading>
          <p className="type-v2-small text-v2-muted-foreground">
            {v2ChatRoleLabel(data.roleId)}
          </p>
        </div>
        <V2Tag tone={data.status === "approved" ? "positive" : "warning"}>
          {t(`status.${data.status}`)}
        </V2Tag>
      </div>
      <ol className="flex flex-col gap-3">
        {data.steps.map((step, index) => (
          <li
            key={`${index}-${step.subject}`}
            className="flex flex-col gap-1 border-t border-v2-border pt-3 first:border-t-0 first:pt-0"
          >
            <p className="type-v2-small text-v2-muted-foreground">
              {t("step", { number: index + 1, days: step.delayDays })}
            </p>
            <span className="type-v2-body font-semibold">{step.subject}</span>
            <p className="type-v2-small whitespace-pre-line">{step.body}</p>
          </li>
        ))}
      </ol>
    </V2ChatCard>
  );
}
