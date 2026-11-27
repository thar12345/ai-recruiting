"use client";

import { PlusIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { V2ActionLink } from "@/features/v2/kit/v2-action-link";
import { V2Card } from "@/features/v2/kit/v2-card";
import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { V2SearchField } from "@/features/v2/kit/v2-search-field";
import { V2Segmented } from "@/features/v2/kit/v2-segmented";
import {
  sampleActiveRoles,
  sampleArchivedRoles,
  sampleCompanyName,
  sampleDraftRoles,
  type DraftRole,
} from "@/features/v2/sample-data/roles";
import { v2Routes } from "@/features/v2/shell/routes";
import { useV2Shell } from "@/features/v2/shell/v2-shell-provider";

import { NewRoleModal } from "./new-role-modal";
import {
  ActiveRolesTable,
  ArchivedRolesTable,
  DraftRolesTable,
  type RolesTableView,
} from "./roles-table";

export type RolesSampleState = "ready" | "empty" | "unavailable";

function matches(query: string, title: string, companyName: string): boolean {
  const needle = query.trim().toLowerCase();

  return (
    needle === "" ||
    title.toLowerCase().includes(needle) ||
    companyName.toLowerCase().includes(needle)
  );
}

export function V2RolesScreen({
  initialView,
  sampleState,
}: Readonly<{
  initialView: RolesTableView;
  sampleState: RolesSampleState;
}>) {
  const t = useTranslations("V2.Roles");
  const create = useTranslations("Product.Roles.create");
  const unavailable = useTranslations("Product.Roles.unavailable");
  const empty = useTranslations("Product.Roles.empty");
  const { showToast } = useV2Shell();
  const [view, setView] = useState<RolesTableView>(initialView);
  const [query, setQuery] = useState("");
  const [createdDrafts, setCreatedDrafts] = useState<readonly DraftRole[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreTriggerFocus = useRef(false);

  useEffect(() => {
    if (modalOpen || !restoreTriggerFocus.current) return;
    restoreTriggerFocus.current = false;
    const frame = requestAnimationFrame(() => triggerRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [modalOpen]);

  const header = (
    <V2PageHeader
      title={t("title")}
      actions={
        <V2PillButton
          ref={triggerRef}
          disabled={sampleState === "unavailable"}
          aria-haspopup="dialog"
          onClick={() => setModalOpen(true)}
        >
          <PlusIcon aria-hidden="true" />
          {create("trigger")}
        </V2PillButton>
      }
    />
  );

  if (sampleState === "unavailable") {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <V2Card role="alert" className="flex flex-col items-start gap-2 p-6">
          <p className="type-v2-section-title">{unavailable("title")}</p>
          <p className="text-v2-muted-foreground">
            {unavailable("description")}
          </p>
          <V2ActionLink href={v2Routes.roles}>{t("retry")}</V2ActionLink>
        </V2Card>
      </div>
    );
  }

  const active = sampleState === "empty" ? [] : sampleActiveRoles;
  const drafts = sampleState === "empty" ? [] : sampleDraftRoles;
  const archived = sampleState === "empty" ? [] : sampleArchivedRoles;
  const allDrafts = [...createdDrafts, ...drafts];

  const visibleActive = active.filter((role) =>
    matches(query, role.title, sampleCompanyName(role.companyId)),
  );
  const visibleDrafts = allDrafts.filter((role) =>
    matches(query, role.title, role.companyName),
  );
  const visibleArchived = archived.filter((role) =>
    matches(query, role.title, sampleCompanyName(role.companyId)),
  );
  const visibleCount = {
    active: visibleActive.length,
    draft: visibleDrafts.length,
    archived: visibleArchived.length,
  }[view];
  const totalCount = {
    active: active.length,
    draft: allDrafts.length,
    archived: archived.length,
  }[view];

  return (
    <div className="flex flex-col gap-6">
      {header}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <V2Segmented
          label={t("tabs.label")}
          value={view}
          onValueChange={setView}
          options={[
            { value: "active", label: t("tabs.active"), count: active.length },
            {
              value: "draft",
              label: t("tabs.draft"),
              count: allDrafts.length,
            },
            {
              value: "archived",
              label: t("tabs.archived"),
              count: archived.length,
            },
          ]}
        />
        <V2SearchField
          label={t("search.label")}
          placeholder={t("search.placeholder")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full sm:w-80"
        />
      </div>

      {visibleCount > 0 ? (
        <>
          {view === "active" ? (
            <ActiveRolesTable roles={visibleActive} />
          ) : null}
          {view === "draft" ? <DraftRolesTable roles={visibleDrafts} /> : null}
          {view === "archived" ? (
            <ArchivedRolesTable roles={visibleArchived} />
          ) : null}
        </>
      ) : totalCount === 0 ? (
        <V2EmptyState
          title={empty(`${view}.title`)}
          description={empty(`${view}.description`)}
        />
      ) : (
        <V2EmptyState title={t("search.noMatches", { query: query.trim() })} />
      )}

      <NewRoleModal
        open={modalOpen}
        nextDraftId={`created-${createdDrafts.length + 1}`}
        onClose={() => {
          restoreTriggerFocus.current = true;
          setModalOpen(false);
        }}
        onCreated={(draft) => {
          restoreTriggerFocus.current = true;
          setCreatedDrafts((current) => [draft, ...current]);
          setView("draft");
          setQuery("");
          setModalOpen(false);
          showToast(
            t("toast.created", {
              title: draft.title,
              company: draft.companyName,
            }),
          );
        }}
      />
    </div>
  );
}
