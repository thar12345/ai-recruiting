"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";

import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2Segmented } from "@/features/v2/kit/v2-segmented";
import {
  activeRoleItem,
  archivedRoleItem,
  draftRoleItem,
  RoleList,
  type RoleListItem,
  type RolesTableView,
} from "@/features/v2/roles/components/role-list";
import type {
  ActiveRole,
  ArchivedRole,
  DraftRole,
} from "@/features/v2/sample-data/roles";

/**
 * The roles under the company cards: Active, Draft and Archived tabs with
 * their counts, one list for the chosen tab, and an empty state. The lists
 * are already the focused company's, and `companyName` is null for All
 * companies. Choosing a row asks the owner to open that role by its key.
 */
export function ClientsRoleList({
  active,
  archived,
  companyName,
  drafts,
  onOpenRole,
  onViewChange,
  view,
}: Readonly<{
  active: readonly ActiveRole[];
  archived: readonly ArchivedRole[];
  companyName: string | null;
  drafts: readonly DraftRole[];
  onOpenRole: (roleKey: string) => void;
  onViewChange: (view: RolesTableView) => void;
  view: RolesTableView;
}>) {
  const t = useTranslations("V2.Clients.list");
  const tabs = useTranslations("V2.Roles.tabs");
  const empty = useTranslations("Product.Roles.empty");
  const views = useTranslations("Product.Roles.table.views");
  const headingId = useId();
  const items: Record<RolesTableView, readonly RoleListItem[]> = {
    active: active.map(activeRoleItem),
    draft: drafts.map(draftRoleItem),
    archived: archived.map(archivedRoleItem),
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={headingId} className="type-v2-section-title wrap-anywhere">
          {companyName === null
            ? t("allRoles")
            : t("companyRoles", { company: companyName })}
        </h2>
        <V2Segmented
          label={tabs("label")}
          value={view}
          onValueChange={onViewChange}
          options={[
            {
              value: "active",
              label: tabs("active"),
              count: items.active.length,
            },
            { value: "draft", label: tabs("draft"), count: items.draft.length },
            {
              value: "archived",
              label: tabs("archived"),
              count: items.archived.length,
            },
          ]}
        />
      </div>
      {items[view].length === 0 ? (
        companyName === null ? (
          <V2EmptyState
            title={empty(`${view}.title`)}
            description={empty(`${view}.description`)}
          />
        ) : (
          <p className="rounded-[1rem] border border-dashed border-v2-input bg-v2-table-header px-6 py-10 text-center text-v2-muted-foreground">
            {t(`emptyForCompany.${view}`, { company: companyName })}
          </p>
        )
      ) : (
        <RoleList
          items={items[view]}
          label={views(`${view}.title`)}
          onOpenRole={onOpenRole}
        />
      )}
    </section>
  );
}
