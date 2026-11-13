import "server-only";

import {
  loadRolesDashboard,
  searchActiveRoleCompanies,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import type { RoleLifecycleStatus } from "@provena/domain";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export type ChatFocusCompany = Readonly<{ companyId: string; name: string }>;

export type ChatFocusRole = Readonly<{
  companyId: string;
  companyName: string;
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

/** The Companies and the Roles a chat can be focused on: active Companies, and Roles that are not archived. */
export type ChatFocusOptions = Readonly<{
  companies: readonly ChatFocusCompany[];
  roles: readonly ChatFocusRole[];
}>;

export type ChatFocusOptionsData =
  | Readonly<{ options: ChatFocusOptions; status: "ready" }>
  | Readonly<{ status: "unavailable" }>;

export async function loadChatFocusOptions(): Promise<ChatFocusOptionsData> {
  const actor = await requireActiveMember();
  const query = {
    actorAuthUserId: actor.authUserId,
    actorMemberId: actor.id,
  };
  let database: Database | undefined;
  let companies: Awaited<ReturnType<typeof searchActiveRoleCompanies>>;
  let active: Awaited<ReturnType<typeof loadRolesDashboard>>;
  let draft: Awaited<ReturnType<typeof loadRolesDashboard>>;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const asOf = new Date();
    [companies, active, draft] = await Promise.all([
      searchActiveRoleCompanies(database, { ...query, limit: 50, query: "" }),
      loadRolesDashboard(database, { ...query, asOf, filter: "active" }),
      loadRolesDashboard(database, { ...query, asOf, filter: "draft" }),
    ]);
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }

  if (
    (!companies.ok && companies.error.kind === "forbidden") ||
    (!active.ok && active.error.kind === "forbidden") ||
    (!draft.ok && draft.error.kind === "forbidden")
  )
    redirect("/not-authorized");
  if (!companies.ok || !active.ok || !draft.ok)
    return Object.freeze({ status: "unavailable" });

  return Object.freeze({
    options: Object.freeze({
      companies: Object.freeze(
        companies.companies.map((company) =>
          Object.freeze({
            companyId: company.companyId,
            name: company.name,
          }),
        ),
      ),
      roles: Object.freeze(
        [...active.rows, ...draft.rows].map((row) =>
          Object.freeze({
            companyId: row.company.companyId,
            companyName: row.company.name,
            roleId: row.roleId,
            status: row.status,
            title: row.title,
          }),
        ),
      ),
    }),
    status: "ready" as const,
  });
}
