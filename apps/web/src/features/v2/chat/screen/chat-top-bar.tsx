"use client";

import { PlusIcon } from "lucide-react";
import type { RefObject } from "react";
import { useTranslations } from "next-intl";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

import type { ChatConversation } from "./chat-engine";
import { ChatHistoryPopover } from "./chat-history-popover";

/** The chat history on the left, New chat on the right. */
export function ChatTopBar({
  conversations,
  currentId,
  onNewChat,
  onOpenChat,
  textareaRef,
}: Readonly<{
  conversations: readonly ChatConversation[];
  currentId: string;
  onNewChat: () => void;
  onOpenChat: (id: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}>) {
  const t = useTranslations("V2.Chat.screen");

  return (
    <div className="flex items-center justify-between gap-2">
      <ChatHistoryPopover
        conversations={conversations}
        currentId={currentId}
        onOpenChat={onOpenChat}
        textareaRef={textareaRef}
      />
      <V2PillButton variant="secondary" onClick={onNewChat}>
        <PlusIcon aria-hidden="true" />
        {t("newChat")}
      </V2PillButton>
    </div>
  );
}
