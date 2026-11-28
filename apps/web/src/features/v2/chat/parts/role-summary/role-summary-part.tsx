import { useTranslations } from "next-intl";

import { V2Progress } from "../../../kit/v2-progress";
import { V2Tag } from "../../../kit/v2-tag";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { RoleSummaryData } from "./schema";

export function RoleSummaryPart({ data }: V2ChatPartProps<RoleSummaryData>) {
  const t = useTranslations("V2.Chat.parts.roleSummary");

  return (
    <V2ChatCard role="group" aria-label={t("label")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <V2ChatCardHeading>{v2ChatRoleLabel(data.roleId)}</V2ChatCardHeading>
        <V2Tag tone={data.status === "active" ? "positive" : "neutral"}>
          {t(`status.${data.status}`)}
        </V2Tag>
      </div>
      <p className="type-v2-small text-v2-muted-foreground">
        {t("approved", {
          approved: data.approvedThisWeek,
          target: data.weeklyTarget,
        })}
      </p>
      <V2Progress
        label={t("progress")}
        value={Math.min(data.approvedThisWeek, data.weeklyTarget)}
        max={Math.max(data.weeklyTarget, 1)}
      />
    </V2ChatCard>
  );
}
