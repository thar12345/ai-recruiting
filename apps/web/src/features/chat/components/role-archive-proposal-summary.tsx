import { useTranslations } from "next-intl";

import { ChatLink } from "@/features/chat/components/chat-link";
import type { RoleArchiveProposalModel } from "@/features/chat/tool-result-view-model";

/**
 * What confirming would change, said before the Member decides: archiving is
 * permanent, stops the Role's outreach and releases its mailboxes. The words
 * match the Role page's own archive dialog.
 */
export function RoleArchiveProposalSummary({
  model,
}: Readonly<{ model: RoleArchiveProposalModel }>) {
  const t = useTranslations("Product.Chat.toolResult.roleArchive");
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
        <li className="type-reading">{t(`status.${model.roleStatus}`)}</li>
        <li className="type-reading font-medium">{t("permanent")}</li>
        <li className="type-reading">{t("stops")}</li>
        <li className="type-reading">{t("readable")}</li>
      </ul>
    </div>
  );
}
