import { useTranslations } from "next-intl";

import { Card } from "@/components/ui/card";
import { ChatLink } from "@/features/chat/components/chat-link";
import { CompanyAvatar } from "@/features/companies/components/company-avatar";
import type {
  CompanyDetailModel,
  CompanyModel,
} from "@/features/chat/tool-result-view-model";

/** A Company's logo, its name as a link to the Company, and its domain. */
export function CompanyIdentity({ model }: Readonly<{ model: CompanyModel }>) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <CompanyAvatar {...model.avatar} />
      <div className="flex min-w-0 flex-col">
        <ChatLink
          className="type-body font-medium break-words text-primary"
          href={model.href}
        >
          {model.name}
        </ChatLink>
        {model.domain === null ? null : (
          <span className="type-caption break-words text-muted-foreground">
            {model.domain}
          </span>
        )}
      </div>
    </div>
  );
}

export function CompanyCard({
  model,
}: Readonly<{ model: CompanyDetailModel }>) {
  const t = useTranslations("Product.Chat.toolResult");
  return (
    <Card className="min-w-0 px-3" size="sm">
      <CompanyIdentity model={model} />
      <p className="type-caption text-muted-foreground">
        {t("counts", model.roleCounts)}
      </p>
    </Card>
  );
}
