"use client";

import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import type { ConversationActionState } from "@/features/chat/conversation-action-state";

/** What a change to a chat came to: saved, or why it was not, in words. */
export function ConversationActionOutcome({
  state,
}: Readonly<{ state: ConversationActionState }>) {
  const t = useTranslations("Product.Chat.shell.details");
  if (state.status === "idle") return null;
  if (state.status === "success")
    return (
      <p className="type-caption text-muted-foreground" role="status">
        {t("saved")}
      </p>
    );
  return (
    <Alert variant="destructive">
      <AlertDescription>{t(`error.${state.code}`)}</AlertDescription>
    </Alert>
  );
}
