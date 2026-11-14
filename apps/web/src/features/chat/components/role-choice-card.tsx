import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { ChatLink } from "@/features/chat/components/chat-link";
import { RoleStatusBadge } from "@/features/chat/components/role-status-badge";
import type { RoleChoiceModel } from "@/features/chat/tool-result-view-model";

/**
 * The open Roles of the focused Company as a pick. A row, or the create action,
 * sends the Member's choice as a chat message; the agent then moves the focus
 * itself, so the card changes nothing on its own. Status is a word, not a colour.
 */
export function RoleChoiceCard({
  model,
  onSend,
  sendDisabled,
}: Readonly<{
  model: RoleChoiceModel;
  onSend: (message: string) => void;
  sendDisabled: boolean;
}>) {
  const t = useTranslations("Product.Chat.toolResult");
  const status = useTranslations("Product.Chat.roleStatus");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="type-label text-muted-foreground">
        {t("roleChoice.label")}
      </p>
      <ChatLink
        className="w-fit type-caption break-words text-muted-foreground"
        href={model.company.href}
      >
        {t("roleChoice.company", { company: model.company.name })}
      </ChatLink>
      <ul
        aria-label={t("roleChoice.label")}
        className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card"
      >
        {model.rows.map((row) => (
          <li className="flex min-w-0" key={row.roleId}>
            <Button
              aria-label={t("roleChoice.useLabel", {
                status: status(row.status),
                title: row.title,
              })}
              className="h-auto min-h-11 w-full min-w-0 justify-between gap-2 rounded-none px-3 py-2 text-left whitespace-normal lg:min-h-9"
              disabled={sendDisabled}
              onClick={() =>
                onSend(
                  t("roleChoice.useMessage", {
                    company: model.company.name,
                    title: row.title,
                  }),
                )
              }
              type="button"
              variant="ghost"
            >
              <span className="min-w-0 type-body font-medium break-words">
                {row.title}
              </span>
              <RoleStatusBadge status={row.status} />
            </Button>
          </li>
        ))}
      </ul>
      {model.openCount > model.rows.length ? (
        <p className="type-caption text-muted-foreground">
          {t("roleChoice.showing", {
            shown: model.rows.length,
            total: model.openCount,
          })}
        </p>
      ) : null}
      <div>
        <Button
          className="h-auto min-h-11 max-w-full py-1.5 text-left break-words whitespace-normal lg:min-h-0"
          disabled={sendDisabled}
          onClick={() => onSend(t("roleChoice.createMessage"))}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("roleChoice.create")}
        </Button>
      </div>
    </div>
  );
}
