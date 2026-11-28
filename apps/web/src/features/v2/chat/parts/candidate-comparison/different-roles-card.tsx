import { TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { v2ChatRoleLabel } from "../shared-labels";
import type { DifferentRolesData } from "./schema";

/** The refusal: a comparison uses one role's must-haves, so mixed roles get no table. */
export function DifferentRolesCard({
  data,
}: Readonly<{ data: DifferentRolesData }>) {
  const t = useTranslations("V2.Chat.parts.candidateComparison");

  return (
    <V2ChatCard
      role="group"
      aria-label={t("label")}
      data-tone="warning"
      className="data-[tone=warning]:bg-v2-warning-tint data-[tone=warning]:text-v2-warning-foreground"
    >
      <div className="flex items-start gap-2">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <V2ChatCardHeading className="text-v2-warning-foreground">
          {t("differentRoles.title")}
        </V2ChatCardHeading>
      </div>
      <p className="type-v2-body">{t("differentRoles.text")}</p>
      <ul className="flex flex-col gap-1 type-v2-small">
        {data.candidates.map((candidate) => (
          <li key={candidate.id}>
            {t("differentRoles.candidateRole", {
              name: candidate.name,
              role: v2ChatRoleLabel(candidate.roleId),
            })}
          </li>
        ))}
      </ul>
    </V2ChatCard>
  );
}
