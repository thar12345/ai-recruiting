"use client";

import { SourcingItemQuestionCard } from "@/features/chat/components/sourcing-item-question-card";
import { SourcingQuestionSetCard } from "@/features/chat/components/sourcing-question-set-card";
import type { SourcingQuestionModel } from "@/features/chat/tool-result-view-model";

/**
 * A `sourcing_question` result as the card its form calls for: up to three
 * questions with recommended answers on one card, or the single question older
 * chats stored.
 */
export function SourcingQuestionCard({
  model,
  onSend,
  sendDisabled,
}: Readonly<{
  model: SourcingQuestionModel;
  onSend: (message: string) => void;
  sendDisabled: boolean;
}>) {
  return model.form === "card" ? (
    <SourcingQuestionSetCard
      model={model}
      onSend={onSend}
      sendDisabled={sendDisabled}
    />
  ) : (
    <SourcingItemQuestionCard
      model={model}
      onSend={onSend}
      sendDisabled={sendDisabled}
    />
  );
}
