import { useTranslations } from "next-intl";

import { ChatLink } from "@/features/chat/components/chat-link";
import type { RoleActivationProposalModel } from "@/features/chat/tool-result-view-model";

/**
 * What confirming would change: the draft Role that becomes active, and the
 * time zone it will store. The zone is on the card because confirming it is the
 * Member's review of it. It is drawn from the proposal itself, so the card says
 * exactly what the confirmation is bound to.
 */
export function RoleActivationProposalSummary({
  model,
}: Readonly<{ model: RoleActivationProposalModel }>) {
  const t = useTranslations("Product.Chat.toolResult.roleActivation");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="type-body text-muted-foreground">{t("title")}</p>
      <div className="flex min-w-0 flex-col gap-1">
        <ChatLink
          className="w-fit type-reading font-semibold break-words text-primary"
          href={model.roleHref}
        >
          {model.roleTitle}
        </ChatLink>
        <p className="type-body break-words text-muted-foreground">
          {t("company", { company: model.companyName })}
        </p>
      </div>
      <ul aria-label={t("factsLabel")} className="flex flex-col gap-1">
        <li className="type-reading">{t("becomesActive")}</li>
        <li className="type-reading break-words">
          {t("timeZone", {
            source: model.timeZoneSource,
            zone: model.timeZone,
          })}
        </li>
        <li className="type-reading">{t("startsNothing")}</li>
      </ul>
    </div>
  );
}
