"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { useV2Shell } from "@/features/v2/shell/v2-shell-provider";
import { simulateSampleRequest } from "@/features/v2/sample-data/simulate";

import type { SamplePause } from "../../sample-data/sourcing";
import { canResume } from "../sourcing-state";
import { pendingClassName } from "./use-simulated-save";

const bannerClassName =
  "flex flex-wrap items-center justify-between gap-3 rounded-[1rem] bg-v2-warning-tint px-4 py-3 text-v2-warning-foreground";

/**
 * Shown when sourcing is off, or paused for a reason. Only the two pauses the
 * repository lets a Member override offer Resume; the others clear by
 * themselves, and their copy says so.
 */
export function SourcingBanner({
  enabled,
  onResume,
  onTurnOn,
  pause,
}: Readonly<{
  enabled: boolean;
  onResume: () => void;
  onTurnOn: () => void;
  pause: SamplePause | null;
}>) {
  const t = useTranslations("V2.Sourcing.banner");
  const tPause = useTranslations("Product.AutonomousSourcing.role.pause");
  const { showToast } = useV2Shell();
  const [resuming, setResuming] = useState(false);

  function pauseText(current: SamplePause): string {
    switch (current.reason) {
      case "queue_full":
        return tPause("reasons.queue_full", {
          count: current.count,
          limit: current.limit,
        });
      case "monthly_cap_reached":
        return tPause("reasons.monthly_cap_reached", { date: current.date });
      case "low_approval":
        return tPause("reasons.low_approval");
      case "targets_exhausted":
        return tPause("reasons.targets_exhausted");
      case "role_inactive":
        return tPause("reasons.role_inactive");
      case "role_brain_not_approved":
        return tPause("reasons.role_brain_not_approved");
    }
  }

  if (!enabled) {
    return (
      <div role="status" className={bannerClassName}>
        <span>{t("off")}</span>
        <V2PillButton variant="secondary" size="compact" onClick={onTurnOn}>
          {t("turnOn")}
        </V2PillButton>
      </div>
    );
  }

  if (pause === null) return null;

  function resume() {
    setResuming(true);
    void simulateSampleRequest(undefined).then(() => {
      setResuming(false);
      onResume();
      showToast(tPause("resumed"));
    });
  }

  return (
    <div role="status" className={bannerClassName}>
      <span>
        <strong>{t("pausedPrefix")}</strong> {pauseText(pause)}
      </span>
      {canResume(pause) ? (
        <V2PillButton
          variant="secondary"
          size="compact"
          className={pendingClassName}
          disabled={resuming}
          focusableWhenDisabled
          onClick={resume}
        >
          {resuming ? tPause("resuming") : tPause("resume")}
        </V2PillButton>
      ) : null}
    </div>
  );
}
