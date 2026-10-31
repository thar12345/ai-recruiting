"use client";

import { useTranslations } from "next-intl";

import type { SourcingChatTurnComponent } from "@provena/application";

import { Button } from "@/components/ui/button";

export type SuggestedActionsComponentValue = Extract<
  SourcingChatTurnComponent,
  { kind: "suggested_actions" }
>;

/**
 * Replies the agent offers, each a button that sends its own words through the
 * composer's path. They answer the newest turn only: an older turn's offer is
 * history, so the parent leaves it out.
 */
export function SuggestedActions({
  component,
  onSend,
  sendDisabled,
}: Readonly<{
  component: SuggestedActionsComponentValue;
  onSend: (message: string) => void;
  sendDisabled: boolean;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <ul
      aria-label={t("components.suggestedActions.label")}
      className="flex flex-wrap gap-2"
    >
      {component.actions.map((action) => (
        <li className="max-w-full min-w-0" key={action.id}>
          <Button
            className="h-auto min-h-11 max-w-full rounded-full py-1.5 text-left break-words whitespace-normal lg:min-h-0"
            disabled={sendDisabled}
            onClick={() => onSend(action.message)}
            size="sm"
            type="button"
            variant="outline"
          >
            {action.label}
          </Button>
        </li>
      ))}
    </ul>
  );
}
