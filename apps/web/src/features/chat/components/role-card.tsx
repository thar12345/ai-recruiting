import { CircleCheckIcon, CircleDashedIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Card } from "@/components/ui/card";
import { ChatLink } from "@/features/chat/components/chat-link";
import { RoleStatusBadge } from "@/features/chat/components/role-status-badge";
import type {
  RoleDetailModel,
  RoleSetupItemKey,
} from "@/features/chat/tool-result-view-model";

const roleSetupItemLabelKey = {
  hiringManager: "role.setupItems.hiringManager",
  jobDescription: "role.setupItems.jobDescription",
  scheduling: "role.setupItems.scheduling",
  slackChannel: "role.setupItems.slackChannel",
} as const satisfies Record<RoleSetupItemKey, string>;

export function RoleCard({ model }: Readonly<{ model: RoleDetailModel }>) {
  const t = useTranslations("Product.Chat.toolResult");
  const remaining = model.setup.filter((entry) => !entry.done).length;
  return (
    <Card className="min-w-0 px-3" size="sm">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <ChatLink
            className="type-reading font-semibold break-words text-primary"
            href={model.href}
          >
            {model.title}
          </ChatLink>
          <RoleStatusBadge status={model.status} />
        </div>
        <ChatLink
          className="w-fit type-body break-words text-muted-foreground"
          href={model.company.href}
        >
          {model.company.name}
        </ChatLink>
      </div>
      <div className="flex flex-col gap-1.5">
        <p className="type-body text-muted-foreground">
          {remaining === 0
            ? t("role.setupComplete")
            : t("role.setupIncomplete", { count: remaining })}
        </p>
        <ul aria-label={t("role.setupLabel")} className="flex flex-col gap-1">
          {model.setup.map((entry) => (
            <li
              className="flex items-center gap-2 type-reading"
              key={entry.item}
            >
              {entry.done ? (
                <CircleCheckIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-success"
                />
              ) : (
                <CircleDashedIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              )}
              <span className="min-w-0 break-words">
                {t(roleSetupItemLabelKey[entry.item])}
              </span>
              <span className="ml-auto shrink-0 type-body text-muted-foreground">
                {entry.done ? t("role.setupDone") : t("role.setupNotDone")}
              </span>
            </li>
          ))}
        </ul>
        <p className="type-body text-muted-foreground">
          {t("role.weeklyTarget", { count: model.weeklyTarget })}
        </p>
      </div>
    </Card>
  );
}
