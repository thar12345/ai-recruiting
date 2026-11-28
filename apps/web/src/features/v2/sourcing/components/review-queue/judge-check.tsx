import { useTranslations } from "next-intl";

import { V2Tag } from "@/features/v2/kit/v2-tag";

import type {
  SampleSourcingResult,
  SourcingReading,
} from "../../../sample-data/sourcing";

const readingTone = {
  met: "positive",
  unclear: "outline",
  notMet: "warning",
} as const satisfies Record<
  SourcingReading,
  "positive" | "outline" | "warning"
>;

/**
 * What the judge made of each must-have in the Role Brain: a reading in words,
 * with the profile's own line as evidence when there is one.
 */
export function JudgeCheck({
  checks,
}: Readonly<{ checks: SampleSourcingResult["checks"] }>) {
  const t = useTranslations("V2.Sourcing.queue");

  return (
    <div className="flex flex-col gap-3">
      <h4 className="font-semibold">{t("judgeTitle")}</h4>
      <ul className="flex flex-col gap-3">
        {checks.map((check) => (
          <li key={check.mustHave} className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <V2Tag tone={readingTone[check.reading]}>
                {t(`reading.${check.reading}`)}
              </V2Tag>
              <span className="font-medium">{check.mustHave}</span>
            </span>
            <span className="type-v2-small text-v2-muted-foreground">
              {check.evidence === null
                ? t("noEvidence")
                : t("evidenceQuote", { quote: check.evidence })}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
