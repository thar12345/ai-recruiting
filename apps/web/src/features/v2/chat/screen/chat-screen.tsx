"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";

import type { V2ChatPartActions } from "@/features/v2/chat/parts/actions";
import { V2Card } from "@/features/v2/kit/v2-card";
import { sampleAccount } from "@/features/v2/sample-data/shared";

import { confirmationEntry, confirmationKey } from "./chat-engine";
import { ChatComposer } from "./chat-composer";
import { ChatEmptyState } from "./chat-empty-state";
import { chatTargetHref, type ChatFocus } from "./chat-focus";
import { ChatMessageList } from "./chat-message-list";
import { ChatTopBar } from "./chat-top-bar";
import { useChatEngine } from "./use-chat-engine";

/**
 * /v2/chat: a scripted assistant over sample data. Nothing is sent anywhere;
 * an answer is picked by the matcher, a confirmation only changes state held
 * here, and a reload starts again from the sample history.
 */
export function ChatScreen({
  initialFocus,
}: Readonly<{ initialFocus: ChatFocus }>) {
  const t = useTranslations("V2.Chat.screen");
  const engine = useChatEngine(initialFocus);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { conversation } = engine;

  function send(text: string): boolean {
    const taken = engine.send(text);

    if (taken) textareaRef.current?.focus();

    return taken;
  }

  function actionsFor(
    message: Extract<
      (typeof conversation.messages)[number],
      { kind: "assistant" }
    >,
  ): V2ChatPartActions {
    return {
      sendPrompt: (prompt) => {
        send(prompt);
      },
      linkTo: (target) => chatTargetHref(target, message.focus),
      openConfirmation: (proposalId, override) =>
        engine.openConfirmation(conversation.id, proposalId, override),
      confirm: (proposalId) =>
        engine.confirm(conversation.id, message.id, proposalId),
      cancel: (proposalId) =>
        engine.cancel(conversation.id, message.id, proposalId),
      confirmationState: (proposalId) =>
        confirmationEntry(
          engine.state,
          conversation.id,
          confirmationKey(message.id, proposalId),
        ).state,
      showToast: engine.showToast,
      busy: engine.busy,
    };
  }

  function focusComposer() {
    textareaRef.current?.focus();
  }

  return (
    <div className="flex flex-col gap-4 md:h-[calc(100svh-5rem)]">
      <h1 className="sr-only">{t("title")}</h1>
      <ChatTopBar
        conversations={engine.state.conversations}
        currentId={conversation.id}
        textareaRef={textareaRef}
        onNewChat={() => {
          engine.newChat();
          focusComposer();
        }}
        onOpenChat={engine.openChat}
      />
      <V2Card className="relative flex min-h-[calc(100svh-14rem)] min-w-0 grow flex-col md:min-h-0">
        {conversation.messages.length === 0 ? (
          <ChatEmptyState name={sampleAccount.name} onAsk={send} />
        ) : (
          <>
            <h2 className="sr-only">{t("log.label")}</h2>
            <ChatMessageList
              actionsFor={actionsFor}
              conversationId={conversation.id}
              messages={conversation.messages}
              working={engine.state.working}
            />
          </>
        )}
        <div className="sticky bottom-0 rounded-b-[1rem] bg-v2-surface p-3 md:static md:p-4">
          <ChatComposer
            busy={engine.busy}
            focus={engine.state.focus}
            onFocusChange={engine.changeFocus}
            onSend={engine.send}
            textareaRef={textareaRef}
          />
        </div>
      </V2Card>
    </div>
  );
}
