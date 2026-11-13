import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { ChatLink } from "@/features/chat/components/chat-link";
import { RoleStatusBadge } from "@/features/chat/components/role-status-badge";
import type {
  RoleHealthModel,
  RoleListModel,
  RoleRowModel,
} from "@/features/chat/tool-result-view-model";

const roleListLabelKey = {
  active: "roleList.labels.active",
  archived: "roleList.labels.archived",
  draft: "roleList.labels.draft",
} as const satisfies Record<RoleListModel["filter"], string>;

const pendingCopyKey = {
  current: "pendingCurrent",
  none: "pendingNone",
  overdue: "pendingOverdue",
} as const satisfies Record<RoleHealthModel["pendingSignal"], string>;

/** The delivery health the Roles register shows, in the register's own words. */
function RoleHealth({ health }: Readonly<{ health: RoleHealthModel }>) {
  const t = useTranslations("Product.Roles.table.health");
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Badge variant={health.behindTarget ? "warning" : "success"}>
        {t("approved", {
          approved: health.approvedThisWeek,
          target: health.weeklyTarget,
        })}
      </Badge>
      <span className="type-caption text-muted-foreground">
        {health.behindTarget ? t("approvalBehind") : t("approvalOnTarget")}
      </span>
      <Badge
        variant={health.pendingSignal === "overdue" ? "destructive" : "outline"}
      >
        {t("pendingCount", { count: health.pendingCount })}
      </Badge>
      <span className="type-caption text-muted-foreground">
        {t(pendingCopyKey[health.pendingSignal])}
      </span>
    </div>
  );
}

function RoleRow({ row }: Readonly<{ row: RoleRowModel }>) {
  const t = useTranslations("Product.Chat.toolResult.role");
  return (
    <li className="flex min-w-0 flex-col gap-1 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <ChatLink
          className="type-body font-medium break-words text-primary"
          href={row.href}
        >
          {row.title}
        </ChatLink>
        <RoleStatusBadge status={row.status} />
      </div>
      <p className="type-caption break-words text-muted-foreground">
        <ChatLink href={row.companyHref}>{row.companyName}</ChatLink>
      </p>
      <p className="type-caption text-muted-foreground">
        {row.assignee === null
          ? t("unassigned")
          : row.assignee.name === null
            ? t("assignedUnnamed")
            : t("assignedTo", { name: row.assignee.name })}
      </p>
      {row.health === null ? null : <RoleHealth health={row.health} />}
    </li>
  );
}

export function RoleListCard({ model }: Readonly<{ model: RoleListModel }>) {
  const t = useTranslations("Product.Chat.toolResult");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="type-label text-muted-foreground">
        {t(roleListLabelKey[model.filter])}
      </p>
      {model.company === null ? null : (
        <p className="type-caption break-words text-muted-foreground">
          {t("roleList.company", { company: model.company.name })}
        </p>
      )}
      <p className="type-caption text-muted-foreground">
        {t("counts", model.counts)}
      </p>
      <ul
        aria-label={t(roleListLabelKey[model.filter])}
        className="flex flex-col divide-y divide-border rounded-xl border border-border bg-card px-3"
      >
        {model.rows.map((row) => (
          <RoleRow key={row.roleId} row={row} />
        ))}
      </ul>
    </div>
  );
}
