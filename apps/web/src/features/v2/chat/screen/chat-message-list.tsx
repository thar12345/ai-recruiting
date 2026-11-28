"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";

import { ProvenaMark } from "@/components/product/provena-mark";
import type { V2ChatPartActions } from "@/features/v2/chat/parts/actions";
import { V2ChatAssistantMessageView } from "@/features/v2/chat/parts/assistant-message";
import { isV2ChatPartKind } from "@/features/v2/chat/parts/kinds";
import { V2ChatTurnSkeleton } from "@/features/v2/chat/parts/part-skeleton";
import { v2ChatFallbackReply } from "@/features/v2/sample-data/chat";

import type { ChatMessage, ChatWorking } from "./chat-engine";

type AssistantMessage = Extract<ChatMessage, { kind: "assistant" }>;

function Avatar() {
  return (
    <span className="mt-0.5 flex shrink-0 items-start">
      <ProvenaMark className="size-7" />
    </span>
  );
}

function scrollToEnd(element: HTMLElement | null) {
  if (typeof element?.scrollIntoView === "function") {
    element.scrollIntoView({ block: "end" });
  }
}

/**
 * The conversation as a polite live region. Each message is an article named
 * "You" or "Provena"; while an answer is coming a "Working" row stands in
 * for it, with a placeholder for each part the answer will have.
 */
export function ChatMessageList({
  actionsFor,
  conversationId,
  messages,
  working,
}: Readonly<{
  actionsFor: (message: AssistantMessage) => V2ChatPartActions;
  conversationId: string;
  messages: readonly ChatMessage[];
  working: ChatWorking | null;
}>) {
  const t = useTranslations("V2.Chat.screen.log");
  const end = useRef<HTMLDivElement>(null);
  const waiting = working?.conversationId === conversationId;
  const count = messages.length;

  useEffect(() => {
    scrollToEnd(end.current);
  }, [conversationId, count, waiting]);

  const expected = (working?.turn?.reply ?? v2ChatFallbackReply).parts.flatMap(
    ({ kind }) => (isV2ChatPartKind(kind) ? [kind] : []),
  );

  return (
    <div
      role="log"
      aria-label={t("label")}
      aria-relevant="additions"
      tabIndex={0}
      className="flex min-h-0 grow flex-col gap-6 rounded-sm p-4 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-v2-accent motion-reduce:scroll-auto md:overflow-y-auto md:scroll-smooth md:p-6"
    >
      {messages.map((message) =>
        message.kind === "user" ? (
          <article
            key={message.id}
            aria-label={t("you")}
            className="flex justify-end"
          >
            <p className="max-w-[85%] rounded-2xl bg-v2-accent-tint px-4 py-2.5 break-words whitespace-pre-wrap">
              {message.text}
            </p>
          </article>
        ) : (
          <article
            key={message.id}
            aria-label={t("assistant")}
            className="flex min-w-0 gap-3"
          >
            <Avatar />
            <div className="min-w-0 grow">
              <V2ChatAssistantMessageView
                actions={actionsFor(message)}
                message={message.reply}
              />
            </div>
          </article>
        ),
      )}
      {waiting ? (
        <div className="flex min-w-0 gap-3">
          <Avatar />
          <div className="flex min-w-0 grow flex-col gap-3">
            <p className="text-v2-muted-foreground">{t("working")}</p>
            <V2ChatTurnSkeleton kinds={expected} />
          </div>
        </div>
      ) : null}
      <div ref={end} aria-hidden="true" />
    </div>
  );
}
