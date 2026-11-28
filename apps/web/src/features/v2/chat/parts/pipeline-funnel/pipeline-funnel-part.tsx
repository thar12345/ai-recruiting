import { useTranslations } from "next-intl";

import { V2Progress } from "../../../kit/v2-progress";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { PipelineFunnelData } from "./schema";

export function PipelineFunnelPart({
  data,
}: V2ChatPartProps<PipelineFunnelData>) {
  const t = useTranslations("V2.Chat.parts.pipelineFunnel");
  const largest = Math.max(1, ...data.stages.map(({ count }) => count));

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <V2ChatCardHeading>{t("label")}</V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {t("window", {
            role: v2ChatRoleLabel(data.roleId),
            days: data.windowDays,
          })}
        </p>
      </div>
      <ol className="flex flex-col gap-3">
        {data.stages.map(({ count, stage }) => (
          <li key={stage} className="flex flex-col gap-1">
            <div className="flex justify-between gap-2 type-v2-body">
              <span>{t(`stage.${stage}`)}</span>
              <span className="font-semibold">{count}</span>
            </div>
            <V2Progress
              label={t(`stage.${stage}`)}
              value={count}
              max={largest}
            />
          </li>
        ))}
      </ol>
    </V2ChatCard>
  );
}
