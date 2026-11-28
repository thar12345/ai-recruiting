import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";

import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { ClarifyingQuestionOption } from "./clarifying-question-option";
import type { ClarifyingQuestionData } from "./schema";

export function ClarifyingQuestionPart({
  actions,
  data,
}: V2ChatPartProps<ClarifyingQuestionData>) {
  const t = useTranslations("V2.Chat.parts.clarifyingQuestion");
  const headingId = useId();
  const hintId = useId();
  const [chosenIndex, setChosenIndex] = useState<number | null>(null);
  const answered = useRef(false);

  function choose(index: number, prompt: string) {
    if (actions.busy || answered.current) return;
    answered.current = true;
    setChosenIndex(index);
    actions.sendPrompt(prompt);
  }

  return (
    <V2ChatCard className="bg-v2-table-header">
      <V2ChatCardHeading id={headingId}>{data.question}</V2ChatCardHeading>
      <div
        role="group"
        aria-labelledby={headingId}
        aria-describedby={hintId}
        className="relative flex flex-col gap-2"
      >
        <span id={hintId} className="sr-only">
          {t("label")}
        </span>
        {data.options.map((option, index) => (
          <ClarifyingQuestionOption
            key={`${index}-${option.label}`}
            chosen={chosenIndex === index}
            label={option.label}
            sub={option.sub}
            unavailable={actions.busy || chosenIndex !== null}
            onChoose={() => choose(index, option.prompt)}
          />
        ))}
      </div>
    </V2ChatCard>
  );
}
