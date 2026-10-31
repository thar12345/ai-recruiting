"use client";

import { useTranslations } from "next-intl";

import type { SourcingChatTurnComponent } from "@provena/application";

import { CitedText } from "../cited-text";
import {
  SuggestedActions,
  type SuggestedActionsComponentValue,
} from "./suggested-actions";

type CompanyListComponentValue = Extract<
  SourcingChatTurnComponent,
  { kind: "company_list" }
>;

/**
 * Companies the agent named, each with its size and a note, in a card. A
 * `suggested_actions` component that follows it in the same turn is drawn under
 * the list, as one answer.
 */
export function CompanyListComponent({
  actions,
  component,
  onSend,
  sendDisabled,
}: Readonly<{
  /** The suggested replies to draw under the list; null when there are none to
   * show, including on a turn that is no longer the newest. */
  actions: SuggestedActionsComponentValue | null;
  component: CompanyListComponentValue;
  onSend: (message: string) => void;
  sendDisabled: boolean;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const label = component.title ?? t("components.companyList.label");
  return (
    <div className="flex flex-col gap-2">
      <p className="type-label break-words text-muted-foreground">{label}</p>
      <ul
        aria-label={label}
        className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card px-3"
      >
        {component.companies.map((company) => (
          <li
            className="flex flex-col gap-0.5 py-2.5 type-body"
            key={company.providerCompanyId}
          >
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 font-medium break-words">
                {company.name}
              </span>
              {company.headcount === null ? null : (
                <span className="shrink-0 type-caption text-muted-foreground">
                  {t("components.companyList.headcount", {
                    count: company.headcount,
                  })}
                </span>
              )}
            </div>
            {company.note === null ? null : (
              <span className="type-caption break-words text-muted-foreground">
                <CitedText text={company.note} />
              </span>
            )}
          </li>
        ))}
      </ul>
      {actions === null ? null : (
        <SuggestedActions
          component={actions}
          onSend={onSend}
          sendDisabled={sendDisabled}
        />
      )}
    </div>
  );
}
