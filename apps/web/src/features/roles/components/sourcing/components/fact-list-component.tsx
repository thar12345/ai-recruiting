"use client";

import { useTranslations } from "next-intl";

import type { SourcingChatTurnComponent } from "@provena/application";

type FactListComponent = Extract<
  SourcingChatTurnComponent,
  { kind: "fact_list" }
>;

/** Labelled facts as a definition list under their title. */
export function FactListComponent({
  component,
}: Readonly<{ component: FactListComponent }>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <div className="flex flex-col gap-1">
      <p className="type-label text-muted-foreground">
        {component.title ?? t("components.factList.label")}
      </p>
      <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1 type-body">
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
