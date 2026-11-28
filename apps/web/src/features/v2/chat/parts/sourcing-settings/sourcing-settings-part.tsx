import { useFormatter, useTranslations } from "next-intl";

import { V2PillButton } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { SourcingSettingsData } from "./schema";

export function SourcingSettingsPart({
  actions,
  data,
}: V2ChatPartProps<SourcingSettingsData>) {
  const t = useTranslations("V2.Chat.parts.sourcingSettings");
  const format = useFormatter();
  const { proposalId } = data;

  return (
    <V2ChatCard>
      <div className="flex flex-col gap-0.5">
        <V2ChatCardHeading>{t("label")}</V2ChatCardHeading>
        <p className="type-v2-small text-v2-muted-foreground">
          {v2ChatRoleLabel(data.roleId)}
        </p>
      </div>
      <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 type-v2-body">
        <dt className="text-v2-muted-foreground">{t("sourcing")}</dt>
        <dd>{data.enabled ? t("on") : t("paused")}</dd>
        <dt className="text-v2-muted-foreground">{t("approvals")}</dt>
        <dd>{data.approvalsPerCycle}</dd>
        <dt className="text-v2-muted-foreground">{t("spendCap")}</dt>
        <dd>
          {format.number(data.weeklySpendCapUsd, {
            style: "currency",
            currency: "USD",
            maximumFractionDigits: 0,
          })}
        </dd>
      </dl>
      {proposalId === undefined ? null : (
        <div>
          <V2PillButton
            size="compact"
            variant="secondary"
            onClick={() => actions.openConfirmation(proposalId)}
          >
            {t("review")}
          </V2PillButton>
        </div>
      )}
    </V2ChatCard>
  );
}
