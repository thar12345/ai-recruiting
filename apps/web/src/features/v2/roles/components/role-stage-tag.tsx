import { useTranslations } from "next-intl";

import { V2Tag } from "@/features/v2/kit/v2-tag";
import type { ActiveRole } from "@/features/v2/sample-data/roles";

/** An active role's stage, written out: its round, interviewing, or paused. */
export function RoleStageTag({
  stage,
}: Readonly<{ stage: ActiveRole["stage"] }>) {
  const t = useTranslations("V2.Roles.stage");
  const table = useTranslations("Product.Roles.table");

  switch (stage.kind) {
    case "sourcing":
      return (
        <V2Tag tone="positive">{t("sourcing", { round: stage.round })}</V2Tag>
      );
    case "outreach":
      return (
        <V2Tag tone="positive">{t("outreach", { round: stage.round })}</V2Tag>
      );
    case "interviewing":
      return <V2Tag tone="positive">{t("interviewing")}</V2Tag>;
    case "paused":
      return <V2Tag tone="neutral">{table("paused")}</V2Tag>;
  }
}
