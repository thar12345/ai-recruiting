"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2SectionCard } from "@/features/v2/kit/v2-section-card";
import { V2Segmented } from "@/features/v2/kit/v2-segmented";
import { useV2Shell } from "@/features/v2/shell/v2-shell-provider";

import {
  sampleMonthlyCapOptions,
  sampleSourcingPolicy,
  type SampleExclusion,
  type SampleMonthlyCapUsd,
  type SamplePause,
} from "../../../sample-data/sourcing";
import { ViewHeading } from "../view-state";
import { useModalSession } from "../use-modal-session";
import { AddExclusionModal } from "./add-exclusion-modal";
import { AutoSourcingSwitch } from "./auto-sourcing-switch";
import { ApprovalTargetStepper } from "./approval-target-stepper";

type CapValue = `${number}` | "none";

function capValue(cap: SampleMonthlyCapUsd): CapValue {
  return cap === null ? "none" : `${cap}`;
}

function PolicyField({
  children,
  label,
}: Readonly<{ children: ReactNode; label: string }>) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-v2-muted-foreground">{label}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}

/** This role's sourcing controls: on or off, spend cap, target and exclusions. */
export function SettingsView({
  enabled,
  exclusions,
  hasExclusion,
  monthlyCapUsd,
  onAddExclusion,
  onCapChange,
  onEnabledChange,
  onTargetChange,
  pause,
  weeklyApprovalTarget,
}: Readonly<{
  enabled: boolean;
  exclusions: readonly SampleExclusion[];
  hasExclusion: (company: string) => boolean;
  monthlyCapUsd: SampleMonthlyCapUsd;
  onAddExclusion: (company: string, note: string) => void;
  onCapChange: (cap: SampleMonthlyCapUsd) => void;
  onEnabledChange: (enabled: boolean) => void;
  onTargetChange: (value: number) => void;
  pause: SamplePause | null;
  weeklyApprovalTarget: number;
}>) {
  const t = useTranslations("V2.Sourcing.settings");
  const { showToast } = useV2Shell();
  const modal = useModalSession();
  const status = !enabled ? "off" : pause === null ? "running" : "paused";

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <ViewHeading title={t("title")} />
      <V2SectionCard title={t("auto.title")} headingLevel={3}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <p className="text-v2-muted-foreground">{t("auto.description")}</p>
          <p className="font-semibold">{t(`auto.status.${status}`)}</p>
          <AutoSourcingSwitch
            label={t("auto.title")}
            checked={enabled}
            onCheckedChange={onEnabledChange}
          />
        </div>
      </V2SectionCard>
      <V2SectionCard title={t("cap.title")} headingLevel={3}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <p className="text-v2-muted-foreground">{t("cap.description")}</p>
          <V2Segmented<CapValue>
            label={t("cap.title")}
            value={capValue(monthlyCapUsd)}
            onValueChange={(value) =>
              onCapChange(
                sampleMonthlyCapOptions.find(
                  (option) => capValue(option) === value,
                ) ?? null,
              )
            }
            options={sampleMonthlyCapOptions.map((option) => ({
              value: capValue(option),
              label:
                option === null
                  ? t("cap.noCap")
                  : t("cap.option", { amount: option }),
            }))}
          />
        </div>
      </V2SectionCard>
      <V2SectionCard title={t("target.title")} headingLevel={3}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <p className="text-v2-muted-foreground">{t("target.description")}</p>
          <ApprovalTargetStepper
            value={weeklyApprovalTarget}
            onChange={onTargetChange}
          />
        </div>
      </V2SectionCard>
      <V2SectionCard
        title={t("exclusions.title")}
        headingLevel={3}
        action={
          <V2PillButton variant="secondary" size="compact" onClick={modal.show}>
            <PlusIcon aria-hidden="true" />
            {t("exclusions.add")}
          </V2PillButton>
        }
      >
        <div className="flex flex-col gap-3 pb-2">
          <p className="px-5 text-v2-muted-foreground">
            {t("exclusions.description")}
          </p>
          {exclusions.length === 0 ? (
            <p className="px-5 pb-3">{t("exclusions.empty")}</p>
          ) : (
            <ul>
              {exclusions.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-v2-border px-5 py-3"
                >
                  <span className="font-semibold">{entry.company}</span>
                  <span className="type-v2-small text-v2-muted-foreground">
                    {t(`exclusions.kind.${entry.kind}`)}
                  </span>
                  <span className="min-w-0">{entry.note}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </V2SectionCard>
      <V2SectionCard title={t("policy.title")} headingLevel={3}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <p className="text-v2-muted-foreground">{t("policy.description")}</p>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <PolicyField label={t("policy.fields.spendCapPerCycle")}>
              {t("policy.values.usd", {
                amount: sampleSourcingPolicy.spendCapPerCycleUsd,
              })}
            </PolicyField>
            <PolicyField label={t("policy.fields.companiesPerCycle")}>
              {t("policy.values.count", {
                amount: sampleSourcingPolicy.companiesPerCycle,
              })}
            </PolicyField>
            <PolicyField label={t("policy.fields.profilesPerCompany")}>
              {t("policy.values.count", {
                amount: sampleSourcingPolicy.profilesPerCompany,
              })}
            </PolicyField>
            <PolicyField label={t("policy.fields.rejectionSampleRate")}>
              {t("policy.values.percent", {
                amount: sampleSourcingPolicy.rejectionSampleRate,
              })}
            </PolicyField>
            <PolicyField label={t("policy.fields.pauseQueueAbove")}>
              {t("policy.values.count", {
                amount: sampleSourcingPolicy.pauseQueueAbove,
              })}
            </PolicyField>
            <PolicyField label={t("policy.fields.learningLinesPerRole")}>
              {t("policy.values.count", {
                amount: sampleSourcingPolicy.learningLinesPerRole,
              })}
            </PolicyField>
          </dl>
          <p className="type-v2-small text-v2-muted-foreground">
            {t("policy.version", { version: sampleSourcingPolicy.version })}
          </p>
        </div>
      </V2SectionCard>
      <AddExclusionModal
        key={modal.session}
        open={modal.open}
        hasExclusion={hasExclusion}
        onAdd={(company, note) => {
          onAddExclusion(company, note);
          showToast(t("exclusions.added", { company: company.trim() }));
        }}
        onClose={modal.hide}
      />
    </div>
  );
}
