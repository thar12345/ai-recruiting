import { useTranslations } from "next-intl";

import { V2Tag } from "../../kit/v2-tag";
import type { CandidateStage } from "../../sample-data/candidates";

const tones = {
  ready: "neutral",
  contacted: "outline",
  replied: "positive",
  withClient: "positive",
  interviewing: "strong",
  declined: "neutral",
  optedOut: "warning",
} as const satisfies Record<CandidateStage, string>;

export function StageTag({ stage }: Readonly<{ stage: CandidateStage }>) {
  const t = useTranslations("V2.Candidates.stage");
  const labels = {
    ready: t("ready"),
    contacted: t("contacted"),
    replied: t("replied"),
    withClient: t("withClient"),
    interviewing: t("interviewing"),
    declined: t("declined"),
    optedOut: t("optedOut"),
  } as const satisfies Record<CandidateStage, string>;

  return <V2Tag tone={tones[stage]}>{labels[stage]}</V2Tag>;
}
