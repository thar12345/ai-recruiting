import Link from "next/link";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChatLink } from "@/features/chat/components/chat-link";
import { RoleStatusBadge } from "@/features/chat/components/role-status-badge";
import type { RoleDraftModel } from "@/features/chat/tool-result-view-model";

const sourceKey = {
  pasted_text: "roleDraft.source.pastedText",
  url: "roleDraft.source.url",
} as const satisfies Record<RoleDraftModel["jobDescriptionSource"], string>;

/**
 * A draft Role the agent made for the Member: where to open it, where the chat's
 * focus went, and how to undo it. There is no discard, so undo is archiving the
 * Role from its own page, and the card says so.
 */
export function RoleDraftCard({ model }: Readonly<{ model: RoleDraftModel }>) {
  const t = useTranslations("Product.Chat.toolResult");
  return (
    <Card className="min-w-0 px-3" size="sm">
      <div className="flex flex-col gap-1">
        <p className="type-label text-muted-foreground">
          {t("roleDraft.label")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <ChatLink
            className="type-card-title font-semibold break-words text-primary"
            href={model.href}
          >
            {model.title}
          </ChatLink>
          <RoleStatusBadge status="draft" />
        </div>
        <ChatLink
          className="w-fit type-caption break-words text-muted-foreground"
          href={model.company.href}
        >
          {model.company.name}
        </ChatLink>
      </div>
      <ul className="flex flex-col gap-0.5 type-caption text-muted-foreground">
        <li>{t(sourceKey[model.jobDescriptionSource])}</li>
        <li>
          {model.focusMoved
            ? t("roleDraft.focusMoved")
            : t("roleDraft.focusNotMoved")}
        </li>
      </ul>
      <div>
        <Link
          aria-label={t("roleDraft.openLabel", { title: model.title })}
          className={buttonVariants({ size: "sm", variant: "outline" })}
          href={model.href}
        >
          {t("roleDraft.open")}
        </Link>
      </div>
      <p className="type-caption text-muted-foreground">
        {t("roleDraft.undoHint")}
      </p>
    </Card>
  );
}
