import { ChevronRightIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { V2Card } from "@/features/v2/kit/v2-card";
import { V2Tag } from "@/features/v2/kit/v2-tag";
import {
  sampleCompanyName,
  type ActiveRole,
  type ArchivedRole,
  type DraftRole,
} from "@/features/v2/sample-data/roles";

import { useRoleStage } from "./role-stage-tag";

export type RolesTableView = "active" | "draft" | "archived";

type RoleListStatus =
  | Readonly<{ kind: "active"; stage: ActiveRole["stage"] }>
  | Readonly<{ kind: "draft"; setup: DraftRole["setup"] }>
  | Readonly<{
      kind: "archived";
      outcome: ArchivedRole["outcome"];
      closedAt: string;
    }>;

/** What a row shows: the role, its company, and where it stands. */
export type RoleListItem = Readonly<{
  key: string;
  title: string;
  companyName: string;
  status: RoleListStatus;
}>;

export function activeRoleItem(role: ActiveRole): RoleListItem {
  return {
    key: role.roleId,
    title: role.title,
    companyName: sampleCompanyName(role.companyId),
    status: { kind: "active", stage: role.stage },
  };
}

export function draftRoleItem(role: DraftRole): RoleListItem {
  return {
    key: role.id,
    title: role.title,
    companyName: role.companyName,
    status: { kind: "draft", setup: role.setup },
  };
}

export function archivedRoleItem(role: ArchivedRole): RoleListItem {
  return {
    key: role.id,
    title: role.title,
    companyName: sampleCompanyName(role.companyId),
    status: {
      kind: "archived",
      outcome: role.outcome,
      closedAt: role.closedAt,
    },
  };
}

type RowTag = Readonly<{
  label: string;
  tone: "positive" | "neutral" | "strong";
}>;

type RowProps = Readonly<{
  item: RoleListItem;
  onOpenRole: (key: string) => void;
}>;

function RoleRowButton({
  item,
  onOpenRole,
  tag,
}: RowProps & Readonly<{ tag: RowTag }>) {
  const t = useTranslations("V2.Roles.list");

  return (
    <li>
      <button
        type="button"
        aria-label={t("row", {
          title: item.title,
          company: item.companyName,
          status: tag.label,
        })}
        onClick={() => onOpenRole(item.key)}
        className="flex min-h-16 w-full cursor-pointer items-center justify-between gap-4 px-5 py-3 text-left hover:bg-v2-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-v2-accent"
      >
        <span className="flex min-w-0 flex-col">
          <span className="type-v2-body font-semibold wrap-anywhere">
            {item.title}
          </span>
          <span className="type-v2-small wrap-anywhere text-v2-muted-foreground">
            {item.companyName}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-3">
          <V2Tag tone={tag.tone}>{tag.label}</V2Tag>
          <ChevronRightIcon
            aria-hidden="true"
            className="size-4 text-v2-muted-foreground"
          />
        </span>
      </button>
    </li>
  );
}

function ActiveRow({
  item,
  onOpenRole,
  stage,
}: RowProps & Readonly<{ stage: ActiveRole["stage"] }>) {
  return (
    <RoleRowButton
      item={item}
      onOpenRole={onOpenRole}
      tag={useRoleStage(stage)}
    />
  );
}

function DraftRow({
  item,
  onOpenRole,
  setup,
}: RowProps & Readonly<{ setup: DraftRole["setup"] }>) {
  const t = useTranslations("V2.Roles.draft.setup");

  return (
    <RoleRowButton
      item={item}
      onOpenRole={onOpenRole}
      tag={{ label: t(setup), tone: "neutral" }}
    />
  );
}

function ArchivedRow({
  closedAt,
  item,
  onOpenRole,
  outcome,
}: RowProps &
  Readonly<{ closedAt: string; outcome: ArchivedRole["outcome"] }>) {
  const t = useTranslations("V2.Roles.archived.closed");
  const format = useFormatter();
  const closedOn = new Date(closedAt);

  return (
    <RoleRowButton
      item={item}
      onOpenRole={onOpenRole}
      tag={{
        label: t(outcome, {
          day: format.dateTime(closedOn, { day: "numeric" }),
          month: format.dateTime(closedOn, { month: "short" }),
        }),
        tone: outcome === "hired" ? "positive" : "neutral",
      }}
    />
  );
}

function RoleRow({ item, onOpenRole }: RowProps) {
  switch (item.status.kind) {
    case "active":
      return (
        <ActiveRow
          item={item}
          onOpenRole={onOpenRole}
          stage={item.status.stage}
        />
      );
    case "draft":
      return (
        <DraftRow
          item={item}
          onOpenRole={onOpenRole}
          setup={item.status.setup}
        />
      );
    case "archived":
      return (
        <ArchivedRow
          closedAt={item.status.closedAt}
          item={item}
          onOpenRole={onOpenRole}
          outcome={item.status.outcome}
        />
      );
  }
}

/**
 * One row per role: its title, its company and a status tag. A row is a single
 * button that asks its owner to open the role it names.
 */
export function RoleList({
  items,
  label,
  onOpenRole,
}: Readonly<{
  items: readonly RoleListItem[];
  label: string;
  onOpenRole: (key: string) => void;
}>) {
  return (
    <V2Card className="overflow-hidden">
      <ul aria-label={label} className="divide-y divide-v2-border">
        {items.map((item) => (
          <RoleRow key={item.key} item={item} onOpenRole={onOpenRole} />
        ))}
      </ul>
    </V2Card>
  );
}
