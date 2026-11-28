import { useTranslations } from "next-intl";

import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { InterviewData } from "./schema";

export function InterviewPart({ data }: V2ChatPartProps<InterviewData>) {
  const t = useTranslations("V2.Chat.parts.interview");

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <V2ChatCardHeading>{data.candidateName}</V2ChatCardHeading>
        <V2Tag tone={data.status === "booked" ? "positive" : "warning"}>
          {t(`status.${data.status}`)}
        </V2Tag>
      </div>
      <p className="type-v2-small text-v2-muted-foreground">
        {v2ChatRoleLabel(data.roleId)}
      </p>
      <p className="type-v2-body">{t(`description.${data.status}`)}</p>
    </V2ChatCard>
  );
}
