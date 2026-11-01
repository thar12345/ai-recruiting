import type { SourcingChatTurnComponent } from "@provena/application";

import { CitedText } from "../cited-text";

type TextComponent = Extract<SourcingChatTurnComponent, { kind: "text" }>;

/** The agent's words as paragraphs: only its citations become links. */
export function TextComponent({
  component,
}: Readonly<{ component: TextComponent }>) {
  return (
    <div className="flex flex-col gap-2">
      {component.paragraphs.map((paragraph, index) => (
        <p className="type-body break-words" key={index}>
          <CitedText text={paragraph} />
        </p>
      ))}
    </div>
  );
}
