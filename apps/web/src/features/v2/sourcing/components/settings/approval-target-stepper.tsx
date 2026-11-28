import { MinusIcon, PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

import {
  maxWeeklyApprovalTarget,
  minWeeklyApprovalTarget,
} from "../../sourcing-state";

const stepButtonClassName = "size-11 px-0 aria-disabled:opacity-50";

/**
 * Lower and raise buttons around the current value. A button at its limit
 * stays focusable and says it is unavailable, so focus is not dropped.
 */
export function ApprovalTargetStepper({
  onChange,
  value,
}: Readonly<{ onChange: (value: number) => void; value: number }>) {
  const t = useTranslations("V2.Sourcing.settings.target");

  return (
    <div className="flex items-center gap-3">
      <V2PillButton
        variant="secondary"
        className={stepButtonClassName}
        aria-label={t("lower")}
        disabled={value <= minWeeklyApprovalTarget}
        focusableWhenDisabled
        onClick={() => onChange(value - 1)}
      >
        <MinusIcon aria-hidden="true" />
      </V2PillButton>
      <output
        aria-live="polite"
        className="min-w-10 text-center type-v2-section-title tabular-nums"
      >
        {value}
      </output>
      <V2PillButton
        variant="secondary"
        className={stepButtonClassName}
        aria-label={t("raise")}
        disabled={value >= maxWeeklyApprovalTarget}
        focusableWhenDisabled
        onClick={() => onChange(value + 1)}
      >
        <PlusIcon aria-hidden="true" />
      </V2PillButton>
    </div>
  );
}
