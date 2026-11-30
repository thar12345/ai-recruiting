import { useTranslations } from "next-intl";

import { V2Tag } from "@/features/v2/kit/v2-tag";
import type { ActiveRole } from "@/features/v2/sample-data/roles";

/** The words and tone of an active role's stage: its round, interviewing, or paused. */
export function useRoleStage(stage: ActiveRole["stage"]): Readonly<{
  label: string;
  tone: "positive" | "neutral" | "strong";
}> {
  const t = useTranslations("V2.Roles.stage");
  const table = useTranslations("Product.Roles.table");

  switch (stage.kind) {
    case "sourcing":
      return {
        label: t("sourcing", { round: stage.round }),
        tone: "positive",
      };
    case "outreach":
      return {
        label: t("outreach", { round: stage.round }),
        tone: "positive",
      };
    case "interviewing":
      return { label: t("interviewing"), tone: "strong" };
    case "paused":
      return { label: table("paused"), tone: "neutral" };
  }
}

/** An active role's stage, written out: its round, interviewing, or paused. */
export function RoleStageTag({
  stage,
}: Readonly<{ stage: ActiveRole["stage"] }>) {
  const { label, tone } = useRoleStage(stage);

  return <V2Tag tone={tone}>{label}</V2Tag>;
}
