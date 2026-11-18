"use client";

import { useTranslations } from "next-intl";

import type { ChatDisplayComponent } from "@/features/chat/chat-part-contract";

type FactListComponent = Extract<ChatDisplayComponent, { kind: "fact_list" }>;

/** Labelled facts as a definition list under their title. */
export function FactListComponent({
  component,
}: Readonly<{ component: FactListComponent }>) {
  const t = useTranslations("Product.Chat.display");
  return (
    <div className="flex flex-col gap-1">
      <p className="type-body text-muted-foreground">
        {component.title ?? t("factList.label")}
      </p>
      <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1 type-reading">
        {component.facts.map((fact, index) => (
          <div className="contents" key={index}>
            <dt className="min-w-0 break-words text-muted-foreground">
              {fact.label}
            </dt>
            <dd className="min-w-0 break-words">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
