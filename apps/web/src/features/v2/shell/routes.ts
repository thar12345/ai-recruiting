import type { Route } from "next";

export const v2Routes = {
  home: "/v2",
  chat: "/v2/chat",
  clients: "/v2/clients",
  /** Redirect-only: the page sends an old Roles address on to Clients. */
  roles: "/v2/roles",
  /** Redirect-only: the page sends an old Companies address on to Clients. */
  companies: "/v2/companies",
  sourcing: "/v2/sourcing",
  candidates: "/v2/candidates",
  outreach: "/v2/outreach",
  triage: "/v2/triage",
  metrics: "/v2/metrics",
  database: "/v2/database",
  mcp: "/v2/mcp",
  settings: "/v2/settings",
} as const;

export type V2Route = (typeof v2Routes)[keyof typeof v2Routes];

export type V2Focus = {
  company?: string | undefined;
  role?: string | undefined;
  view?: string | undefined;
};

/** A /v2 link, with the company, role and view a screen should open on. */
export function v2Href(route: V2Route, focus: V2Focus = {}): Route {
  const query = new URLSearchParams();

  for (const key of ["company", "role", "view"] as const) {
    const value = focus[key];
    if (value !== undefined && value !== "") query.set(key, value);
  }

  const search = query.toString();

  return (search === "" ? route : `${route}?${search}`) as Route;
}
