import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { V2ChatPromptButton } from "../chat-prompt-button";
import type { ClarifyingQuestionData } from "./schema";

export function ClarifyingQuestionPart({
  actions,
  data,
}: V2ChatPartProps<ClarifyingQuestionData>) {
  const t = useTranslations("V2.Chat.parts.clarifyingQuestion");

  return (
    <V2ChatCard>
      <V2ChatCardHeading>{data.question}</V2ChatCardHeading>
      <ul aria-label={t("label")} className="flex flex-wrap gap-2">
        {data.options.map((option, index) => (
          <li key={`${index}-${option.label}`} className="min-w-0">
            <V2ChatPromptButton actions={actions} prompt={option.prompt}>
              <span className="flex flex-col">
                <span>{option.label}</span>
                {option.sub === undefined ? null : (
                  <span className="type-v2-small font-normal text-v2-muted-foreground">
                    {option.sub}
                  </span>
                )}
              </span>
            </V2ChatPromptButton>
          </li>
        ))}
      </ul>
    </V2ChatCard>
  );
}
