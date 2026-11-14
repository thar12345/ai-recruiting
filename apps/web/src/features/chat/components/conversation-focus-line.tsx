import { CrosshairIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import type { ConversationFocusModel } from "@/features/chat/tool-result-view-model";

/** What the chat is now about, as a quiet line the reply can point at. */
export function ConversationFocusLine({
  model,
}: Readonly<{ model: ConversationFocusModel }>) {
  const t = useTranslations("Product.Chat.toolResult.conversationFocus");
  const format = useFormatter();
  const names = [model.company, model.role].filter(
    (name): name is string => name !== null,
  );
  return (
    <p className="flex items-center gap-1.5 type-caption text-muted-foreground">
      <CrosshairIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 break-words">
        {names.length === 0
          ? t("cleared")
          : t("set", { focus: format.list(names, { type: "unit" }) })}
      </span>
    </p>
  );
}
