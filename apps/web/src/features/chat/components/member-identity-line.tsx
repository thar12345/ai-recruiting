import { UserRoundIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import type { MemberIdentityModel } from "@/features/chat/tool-result-view-model";

/** Who the chat is talking to: the name only, never an id. */
export function MemberIdentityLine({
  model,
}: Readonly<{ model: MemberIdentityModel }>) {
  const t = useTranslations("Product.Chat.toolResult.memberIdentity");
  return (
    <p className="flex items-center gap-1.5 type-caption text-muted-foreground">
      <UserRoundIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 break-words">
        {model.displayName === null
          ? t("signedIn")
          : t("signedInAs", { name: model.displayName })}
      </span>
    </p>
  );
}
