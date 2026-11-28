import { useTranslations } from "next-intl";

import type { V2ChatPartProps } from "../actions";
import { V2ChatPromptButton } from "../chat-prompt-button";
import type { FollowUpSuggestionsData } from "./schema";

/**
 * The "Next" label and the chips share one wrapping row, as in the design. A
 * chip only asks the chat the question it shows; it never carries a write.
 */
export function FollowUpSuggestionsPart({
  actions,
  data,
}: V2ChatPartProps<FollowUpSuggestionsData>) {
  const t = useTranslations("V2.Chat.parts.followUpSuggestions");

  return (
    <div className="flex items-start gap-2">
      <span className="inline-flex min-h-9 shrink-0 items-center type-v2-label font-semibold text-v2-muted-foreground">
        {t("next")}
      </span>
      <ul
        aria-label={t("label")}
        className="flex min-w-0 flex-1 flex-wrap gap-2"
      >
        {data.prompts.map((prompt, index) => (
          <li key={`${index}-${prompt}`} className="max-w-full min-w-0">
            <V2ChatPromptButton
              actions={actions}
              prompt={prompt}
              className="font-normal"
            >
              {prompt}
            </V2ChatPromptButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
