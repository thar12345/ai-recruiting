import type { ChatDisplayComponent } from "@/features/chat/chat-part-contract";

import { CitedText } from "./cited-text";

type TextComponent = Extract<ChatDisplayComponent, { kind: "text" }>;

/** The agent's words as paragraphs: only its citations become links. */
export function TextComponent({
  component,
}: Readonly<{ component: TextComponent }>) {
  return (
    <div className="flex flex-col gap-3">
      {component.paragraphs.map((paragraph, index) => (
        <p className="type-reading break-words" key={index}>
          <CitedText text={paragraph} />
        </p>
      ))}
    </div>
  );
}
