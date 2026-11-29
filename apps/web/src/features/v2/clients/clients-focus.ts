import type { Route } from "next";

import { v2Href, v2Routes } from "@/features/v2/shell/routes";

import {
  sampleActiveRoles,
  sampleArchivedRoles,
  sampleDraftRoles,
  type ActiveRole,
  type ArchivedRole,
  type DraftRole,
} from "../sample-data/roles";
import { sampleCompanies, type SampleCompanyId } from "../sample-data/shared";
import type { RolesTableView } from "../roles/components/roles-table";

/** `empty` and `unavailable` are previews of states a click cannot reach. */
export type ClientsPreviewState = "ready" | "empty" | "unavailable";

/**
 * Everything the address says about the Clients screen. A role is named by its
 * key: an active role by its sample role id, any other role by its own id.
 */
export type ClientsAddress = Readonly<{
  companyId: SampleCompanyId | null;
  roleKey: string | null;
  view: RolesTableView;
  previewState: ClientsPreviewState;
}>;

/** Both `URLSearchParams` and Next's `useSearchParams` result fit. */
export type ClientsQuery = Readonly<{ get: (name: string) => string | null }>;

type QueryRecord = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

/** The first value of each parameter, as `URLSearchParams.get` reads it. */
export function clientsQueryOf(record: QueryRecord): ClientsQuery {
  return {
    get: (name) => {
      const value = record[name];

      return (typeof value === "string" ? value : value?.[0]) ?? null;
    },
  };
}

/** The key that names a role in the address. */
export function clientsRoleKey(
  role: ActiveRole | DraftRole | ArchivedRole,
): string {
  return "roleId" in role ? role.roleId : role.id;
}

type RoleRef = Readonly<{ key: string; companyId: SampleCompanyId | null }>;

function roleRefs(createdDrafts: readonly DraftRole[]): readonly RoleRef[] {
  return [
    ...sampleActiveRoles,
    ...createdDrafts,
    ...sampleDraftRoles,
    ...sampleArchivedRoles,
  ].map((role) => ({ key: clientsRoleKey(role), companyId: role.companyId }));
}

function parsePreviewState(value: string | null): ClientsPreviewState {
  return value === "empty" || value === "unavailable" ? value : "ready";
}

function parseView(value: string | null): RolesTableView {
  return value === "draft" || value === "archived" ? value : "active";
}

/**
 * The company, role, tab and preview state `?company=`, `?role=`, `?view=` and
 * `?state=` name. An unknown company shows All companies, a role alone brings
 * its own company, and a role from another company is dropped. A preview
 * state shows no focus. `createdDrafts` are the drafts made in this browser
 * session, which a role key may also name.
 */
export function parseClientsFocus(
  query: ClientsQuery,
  createdDrafts: readonly DraftRole[] = [],
): ClientsAddress {
  const previewState = parsePreviewState(query.get("state"));
  const view = parseView(query.get("view"));

  if (previewState !== "ready") {
    return { companyId: null, roleKey: null, view, previewState };
  }

  const role = roleRefs(createdDrafts).find(
    (candidate) => candidate.key === query.get("role"),
  );
  const company = sampleCompanies.find(
    (candidate) => candidate.id === query.get("company"),
  )?.id;

  if (company === undefined) {
    return {
      companyId: role?.companyId ?? null,
      roleKey: role?.key ?? null,
      view,
      previewState,
    };
  }
  if (role === undefined || role.companyId !== company) {
    return { companyId: company, roleKey: null, view, previewState };
  }

  return { companyId: company, roleKey: role.key, view, previewState };
}

/** The address for a focus. A preview state is kept and carries no focus. */
export function clientsHref(address: ClientsAddress): Route {
  const ready = address.previewState === "ready";
  const href = v2Href(v2Routes.clients, {
    company: ready ? (address.companyId ?? undefined) : undefined,
    role: ready ? (address.roleKey ?? undefined) : undefined,
    view: address.view === "active" ? undefined : address.view,
  });

  if (ready) return href;

  return `${href}${href.includes("?") ? "&" : "?"}state=${address.previewState}` as Route;
}

/** Where an old Roles address lands: its company, role, tab and state carry over. */
export function clientsHrefFromRoles(query: ClientsQuery): Route {
  return clientsHref(parseClientsFocus(query));
}

/** Where an old Companies address lands: its company and state carry over. */
export function clientsHrefFromCompanies(query: ClientsQuery): Route {
  return clientsHref(
    parseClientsFocus({
      get: (name) =>
        name === "company" || name === "state" ? query.get(name) : null,
    }),
  );
}
