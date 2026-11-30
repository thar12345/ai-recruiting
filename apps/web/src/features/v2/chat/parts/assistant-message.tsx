"use client";

import { useTranslations } from "next-intl";

import { V2Tag } from "../../kit/v2-tag";
import type { V2ChatPartActions } from "./actions";
import { V2ChatPart } from "./chat-part";
import type { V2ChatAssistantMessage } from "./message";
import { V2ChatTargetLink } from "./target-link";

function Label({ children }: Readonly<{ children: string }>) {
  return (
    <span className="type-v2-label font-semibold text-v2-muted-foreground">
      {children}
    </span>
  );
}

/**
 * One assistant answer: what was checked, the text, the parts in order, a
 * closing note, the screens it links to, then follow-up suggestions. The
 * avatar, the person's own bubble and the live region belong to the screen.
 */
export function V2ChatAssistantMessageView({
  actions,
  message,
}: Readonly<{
  actions: V2ChatPartActions;
  message: V2ChatAssistantMessage;
}>) {
  const t = useTranslations("V2.Chat.message");
  const paragraphs = message.text
    .split(/\n\s*\n/u)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");

  return (
    <div
      data-slot="chat-assistant-message"
      className="flex min-w-0 flex-col gap-3 type-v2-body"
    >
      {message.checked.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Label>{t("checked")}</Label>
          <ul className="flex flex-wrap gap-2">
            {message.checked.map((item, index) => (
              <li key={`${index}-${item}`}>
                <V2Tag tone="neutral">{item}</V2Tag>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {paragraphs.map((paragraph, index) => (
        <p key={`${index}-${paragraph}`} className="break-words">
          {paragraph}
        </p>
      ))}
      {message.parts.map((part, index) => (
        <V2ChatPart
          key={`${index}-${part.kind}`}
          part={part}
          actions={actions}
        />
      ))}
      {message.note === undefined || message.note === "" ? null : (
        <p className="break-words">{message.note}</p>
      )}
      {message.openIn.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Label>{t("openIn")}</Label>
          <ul className="flex flex-wrap gap-x-4 gap-y-1">
            {message.openIn.map((target, index) => (
              <li key={`${index}-${target.screen}`}>
                <V2ChatTargetLink actions={actions} target={target} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {message.followUps.length > 0 ? (
        <V2ChatPart
          part={{
            kind: "follow-up-suggestions",
            data: { prompts: message.followUps },
          }}
          actions={actions}
        />
      ) : null}
    </div>
  );
}
