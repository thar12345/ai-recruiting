"use client";

import { useTranslations } from "next-intl";

import { V2PillButton } from "@/features/v2/kit/v2-pill-button";

const suggestionKeys = [
  "attention",
  "review",
  "heldReply",
  "roleHealth",
  "signals",
  "createRole",
] as const;

/** A new chat: the question to start from, and six prompts to click. */
export function ChatEmptyState({
  onAsk,
}: Readonly<{ onAsk: (prompt: string) => void }>) {
  const t = useTranslations("V2.Chat.screen.empty");

  return (
    <div className="flex grow flex-col items-center justify-center gap-6 px-4 py-10 text-center">
      <h2 className="type-v2-page-title">{t("heading")}</h2>
      <div
        role="group"
        aria-label={t("suggestionsLabel")}
        className="flex max-w-3xl flex-wrap justify-center gap-2"
      >
        {suggestionKeys.map((key) => (
          <V2PillButton
            key={key}
            variant="secondary"
            size="compact"
            className="h-auto max-w-full min-w-0 py-2 whitespace-normal"
            onClick={() => onAsk(t(`suggestions.${key}`))}
          >
            {t(`suggestions.${key}`)}
          </V2PillButton>
        ))}
      </div>
    </div>
  );
}
