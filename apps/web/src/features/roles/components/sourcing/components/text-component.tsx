import type { SourcingChatTurnComponent } from "@provena/application";

type TextComponent = Extract<SourcingChatTurnComponent, { kind: "text" }>;

/** The agent's words as plain paragraphs: nothing is read as markup. */
export function TextComponent({
  component,
}: Readonly<{ component: TextComponent }>) {
  return (
    <div className="flex flex-col gap-2">
      {component.paragraphs.map((paragraph, index) => (
        <p className="type-body break-words" key={index}>
          {paragraph}
        </p>
      ))}
    </div>
  );
}
