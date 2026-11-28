import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatPromptButton } from "../chat-prompt-button";
import type { FollowUpSuggestionsData } from "./schema";

export function FollowUpSuggestionsPart({
  actions,
  data,
}: V2ChatPartProps<FollowUpSuggestionsData>) {
  const t = useTranslations("V2.Chat.parts.followUpSuggestions");

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="type-v2-label font-semibold text-v2-muted-foreground">
        {t("next")}
      </span>
      <ul aria-label={t("label")} className="flex flex-wrap gap-2">
        {data.prompts.map((prompt, index) => (
          <li key={`${index}-${prompt}`} className="min-w-0">
            <V2ChatPromptButton actions={actions} prompt={prompt}>
              {prompt}
            </V2ChatPromptButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
