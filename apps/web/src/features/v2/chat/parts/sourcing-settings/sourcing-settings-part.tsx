import { useFormatter, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { SourcingSettingsData } from "./schema";
import { SourcingSettingsActionButton } from "./settings-action-button";

function SettingRow({
  action,
  children,
  label,
}: Readonly<{ action?: ReactNode; children: ReactNode; label: string }>) {
  return (
    <div className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:grid sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:gap-x-4">
      <dt className="type-v2-body text-v2-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">{children}</div>
        {action}
      </dd>
    </div>
  );
}

function Value({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <p className="min-w-0 type-v2-body font-semibold break-words text-v2-foreground">
      {children}
    </p>
  );
}

export function SourcingSettingsPart({
  actions,
  data,
}: V2ChatPartProps<SourcingSettingsData>) {
  const t = useTranslations("V2.Chat.parts.sourcingSettings");
  const format = useFormatter();
  const headingId = useId();
  const { changePrompts, proposalId, schedule } = data;
  const role = v2ChatRoleLabel(data.roleId);

  function change(prompt: string, label: string) {
    return (
      <SourcingSettingsActionButton
        accessibleName={label}
        busy={actions.busy}
        label={t("changeAction")}
        onPress={() => actions.sendPrompt(prompt)}
      />
    );
  }

  const toggle =
    proposalId === undefined ? undefined : (
      <SourcingSettingsActionButton
        accessibleName={data.enabled ? t("pauseLabel") : t("resumeLabel")}
        busy={actions.busy}
        label={data.enabled ? t("pause") : t("resume")}
        onPress={() => actions.openConfirmation(proposalId)}
      />
    );

  return (
    <V2ChatCard role="group" aria-labelledby={headingId}>
      <div className="flex flex-col gap-0.5">
        <p className="type-v2-label tracking-table-heading text-v2-muted-foreground uppercase">
          {t("label")}
        </p>
        <V2ChatCardHeading id={headingId}>{role}</V2ChatCardHeading>
      </div>
      <dl className="divide-y divide-v2-border">
        <SettingRow label={t("sourcing")} action={toggle}>
          <Value>{data.enabled ? t("on") : t("paused")}</Value>
          {schedule.status === "paused" ? (
            <p className="type-v2-small text-v2-muted-foreground">
              {schedule.reason}
            </p>
          ) : null}
        </SettingRow>
        <SettingRow
          label={t("approvals")}
          action={
            changePrompts === undefined
              ? undefined
              : change(
                  changePrompts.approvalsPerCycle,
                  t("changeApprovalsLabel"),
                )
          }
        >
          <Value>{format.number(data.approvalsPerCycle)}</Value>
        </SettingRow>
        <SettingRow
          label={t("spendCap")}
          action={
            changePrompts === undefined
              ? undefined
              : change(changePrompts.weeklySpendCap, t("changeSpendCapLabel"))
          }
        >
          <Value>
            {format.number(data.weeklySpendCapUsd, {
              style: "currency",
              currency: "USD",
              maximumFractionDigits: 0,
            })}
          </Value>
        </SettingRow>
        <SettingRow label={t("nextCycle")}>
          <Value>
            {schedule.status === "scheduled"
              ? t("nextCycleScheduled", {
                  cycle: schedule.cycle,
                  percent: schedule.reviewedPercent,
                })
              : t("nextCyclePaused")}
          </Value>
        </SettingRow>
      </dl>
    </V2ChatCard>
  );
}
