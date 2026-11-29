"use client";

import { PlusIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";

import { CompanyCard } from "@/features/v2/companies/components/company-card";
import { NewCompanyModal } from "@/features/v2/companies/components/new-company-modal";
import { V2ActionLink } from "@/features/v2/kit/v2-action-link";
import { V2Card } from "@/features/v2/kit/v2-card";
import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";
import { V2PageHeader } from "@/features/v2/kit/v2-page-header";
import { V2PillButton } from "@/features/v2/kit/v2-pill-button";
import { NewRoleModal } from "@/features/v2/roles/components/new-role-modal";
import type { RolesTableView } from "@/features/v2/roles/components/role-list";
import {
  sampleCompanyCards,
  type SampleCompanyCard,
} from "@/features/v2/sample-data/companies";
import {
  sampleActiveRoles,
  sampleArchivedRoles,
  sampleCompanyName,
  sampleDraftRoles,
  type ActiveRole,
  type ArchivedRole,
  type DraftRole,
} from "@/features/v2/sample-data/roles";
import { sampleCompanies } from "@/features/v2/sample-data/shared";
import { v2Routes } from "@/features/v2/shell/routes";
import { useV2Shell } from "@/features/v2/shell/v2-shell-provider";

import {
  clientsHref,
  parseClientsFocus,
  type ClientsAddress,
} from "../clients-focus";
import { ClientsFocusRows, type ClientsRoleChip } from "./clients-focus-rows";
import { ClientsRoleList } from "./clients-role-list";
import { RoleDetail, type ClientsDetailRole } from "./role-detail";

function detailOf(
  roleKey: string | null,
  active: readonly ActiveRole[],
  drafts: readonly DraftRole[],
  archived: readonly ArchivedRole[],
): ClientsDetailRole | null {
  if (roleKey === null) return null;

  const activeRole = active.find((role) => role.roleId === roleKey);
  if (activeRole !== undefined) return { kind: "active", role: activeRole };
  const draftRole = drafts.find((role) => role.id === roleKey);
  if (draftRole !== undefined) return { kind: "draft", role: draftRole };
  const archivedRole = archived.find((role) => role.id === roleKey);
  if (archivedRole !== undefined) {
    return { kind: "archived", role: archivedRole };
  }

  return null;
}

/**
 * Clients: every client company and its roles, narrowed by a Company then
 * Role focus. The address is the only record of the focus and the tab, so a
 * view survives a reload and can be shared; a company or role change adds a
 * history entry and a tab change replaces the current one. Companies and
 * Drafts created here, like everything else on the screen, live only in this
 * component's state.
 */
export function ClientsScreen() {
  const t = useTranslations("V2.Clients");
  const createRole = useTranslations("Product.Roles.create");
  const createCompany = useTranslations("Product.Companies.create");
  const companiesEmpty = useTranslations("Product.Companies.empty");
  const { showToast } = useV2Shell();
  const searchParams = useSearchParams();
  const [createdDrafts, setCreatedDrafts] = useState<readonly DraftRole[]>([]);
  const [createdCards, setCreatedCards] = useState<
    readonly SampleCompanyCard[]
  >([]);
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const roleTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreRoleTriggerFocus = useRef(false);
  const companyRowRef = useRef<HTMLDivElement>(null);
  const focusPressedCompany = useRef(false);

  const address = parseClientsFocus(searchParams, createdDrafts);
  const { companyId, previewState, roleKey, view } = address;

  useEffect(() => {
    if (roleModalOpen || !restoreRoleTriggerFocus.current) return;
    restoreRoleTriggerFocus.current = false;
    const frame = requestAnimationFrame(() => roleTriggerRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [roleModalOpen]);

  useEffect(() => {
    if (!focusPressedCompany.current) return;
    focusPressedCompany.current = false;
    companyRowRef.current
      ?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      ?.focus();
  }, [companyId]);

  function go(next: Partial<ClientsAddress>, mode: "push" | "replace") {
    const href = clientsHref({ ...address, ...next });

    if (mode === "replace") {
      history.replaceState(null, "", href);
    } else if (href !== `${location.pathname}${location.search}`) {
      history.pushState(null, "", href);
    }
  }

  function changeView(next: RolesTableView) {
    go({ view: next }, "replace");
  }

  const unavailable = previewState === "unavailable";
  const header = (
    <V2PageHeader
      title={t("title")}
      actions={
        <>
          <V2PillButton
            variant="secondary"
            disabled={unavailable}
            aria-haspopup="dialog"
            onClick={() => setCompanyModalOpen(true)}
          >
            <PlusIcon aria-hidden="true" />
            {createCompany("trigger")}
          </V2PillButton>
          <V2PillButton
            ref={roleTriggerRef}
            disabled={unavailable}
            aria-haspopup="dialog"
            onClick={() => setRoleModalOpen(true)}
          >
            <PlusIcon aria-hidden="true" />
            {createRole("trigger")}
          </V2PillButton>
        </>
      }
    />
  );

  if (unavailable) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        <V2Card role="alert" className="flex flex-col items-start gap-2 p-6">
          <p className="type-v2-section-title">{t("unavailable.title")}</p>
          <p className="text-v2-muted-foreground">
            {t("unavailable.description")}
          </p>
          <V2ActionLink href={v2Routes.clients}>{t("retry")}</V2ActionLink>
        </V2Card>
      </div>
    );
  }

  const empty = previewState === "empty";
  const cards = empty ? createdCards : [...createdCards, ...sampleCompanyCards];
  const allDrafts = [...createdDrafts, ...(empty ? [] : sampleDraftRoles)];
  const allActive = empty ? [] : sampleActiveRoles;
  const allArchived = empty ? [] : sampleArchivedRoles;

  const inFocus = <T extends { companyId: string | null }>(
    items: readonly T[],
  ) =>
    companyId === null
      ? items
      : items.filter((item) => item.companyId === companyId);
  const active = inFocus(allActive);
  const drafts = inFocus(allDrafts);
  const archived = inFocus(allArchived);
  const visibleCards = inFocus(cards);

  const detail = detailOf(roleKey, allActive, allDrafts, allArchived);

  const roleChips: readonly ClientsRoleChip[] =
    companyId === null
      ? []
      : [
          ...active.map((role) => ({ key: role.roleId, title: role.title })),
          ...drafts.map((role) => ({ key: role.id, title: role.title })),
          ...archived
            .filter((role) => role.id === roleKey)
            .map((role) => ({ key: role.id, title: role.title })),
        ];

  const companyName = companyId === null ? null : sampleCompanyName(companyId);

  return (
    <div className="flex flex-col gap-6">
      {header}
      <ClientsFocusRows
        companies={empty ? [] : sampleCompanies}
        companyId={companyId}
        companyRowRef={companyRowRef}
        onFocusChange={(next) => go(next, "push")}
        roleChips={roleChips}
        roleKey={roleKey}
      />

      {detail === null ? (
        <>
          {visibleCards.length === 0 ? (
            <V2EmptyState
              title={companiesEmpty("title")}
              description={companiesEmpty("description")}
            />
          ) : (
            <ul
              aria-label={t("grid.label")}
              className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 xl:grid-cols-3"
            >
              {visibleCards.map((card) => (
                <CompanyCard
                  key={card.key}
                  card={card}
                  nameHref={
                    card.companyId === null || card.companyId === companyId
                      ? null
                      : clientsHref({
                          ...address,
                          companyId: card.companyId,
                          roleKey: null,
                        })
                  }
                  onNameNavigate={() => {
                    focusPressedCompany.current = true;
                    go({ companyId: card.companyId, roleKey: null }, "push");
                  }}
                />
              ))}
            </ul>
          )}
          <ClientsRoleList
            active={active}
            archived={archived}
            companyName={companyName}
            drafts={drafts}
            onOpenRole={(key) => go({ roleKey: key }, "push")}
            onViewChange={changeView}
            view={view}
          />
        </>
      ) : (
        <RoleDetail detail={detail} />
      )}

      <NewCompanyModal
        open={companyModalOpen}
        onOpenChange={setCompanyModalOpen}
        existingCards={cards}
        onCreated={(card) => {
          setCreatedCards((current) => [card, ...current]);
          go({ companyId: null, roleKey: null }, "push");
          showToast(t("toast.companyCreated", { name: card.name }));
        }}
      />
      <NewRoleModal
        open={roleModalOpen}
        nextDraftId={`created-${createdDrafts.length + 1}`}
        onClose={() => {
          restoreRoleTriggerFocus.current = true;
          setRoleModalOpen(false);
        }}
        onCreated={(draft) => {
          restoreRoleTriggerFocus.current = true;
          setCreatedDrafts((current) => [draft, ...current]);
          setRoleModalOpen(false);
          go(
            { companyId: draft.companyId, roleKey: null, view: "draft" },
            "push",
          );
          showToast(
            t("toast.roleCreated", {
              title: draft.title,
              company: draft.companyName,
            }),
          );
        }}
      />
    </div>
  );
}
