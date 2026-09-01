import "server-only";

import {
  loadRolesDashboard,
  searchActiveRoleCompanies,
  type RoleCompanyOption,
  type RoleDashboardRow,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import type { RoleDashboardFilter, RoleLifecycleStatus } from "@provena/domain";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export type RoleDashboardRowView = Readonly<{
  activity:
    | Readonly<{
        availability: "available";
        contactedCount: number;
        inSequenceCount: number;
      }>
    | Readonly<{ availability: "unavailable" }>;
  assigneeLabel: string | null;
  company: Readonly<{ name: string; slug: string }>;
  health: Readonly<{
    approvalSignal: "behind_target" | "on_target";
    approvedThisWeek: number;
    oldestPendingBusinessDays: number | null;
    pendingCount: number;
    pendingSignal: "current" | "none" | "overdue";
    totalSubmitted: number;
    weeklyTarget: number;
  }>;
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

export type RolesDashboardView = Readonly<{
  companyOptions: readonly RoleCompanyOption[];
  counts: Readonly<{ active: number; archived: number; draft: number }>;
  filter: RoleDashboardFilter;
  rows: readonly RoleDashboardRowView[];
}>;

export type RolesPageState =
  | Readonly<{ status: "ready"; view: RolesDashboardView }>
  | Readonly<{ status: "unavailable" }>;

function projectAssigneeLabel(row: RoleDashboardRow): string | null {
  if (row.assignee === null) return null;
  return row.assignee.displayName ?? row.assignee.email;
}

function projectRow(row: RoleDashboardRow): RoleDashboardRowView {
  return Object.freeze({
    activity:
      row.activity.availability === "available"
        ? Object.freeze({
            availability: "available" as const,
            contactedCount: row.activity.contactedCount,
            inSequenceCount: row.activity.inSequenceCount,
          })
        : Object.freeze({ availability: "unavailable" as const }),
    assigneeLabel: projectAssigneeLabel(row),
    company: Object.freeze({
      name: row.company.name,
      slug: row.company.slug,
    }),
    health: Object.freeze({ ...row.health }),
    roleId: row.roleId,
    status: row.status,
    title: row.title,
  });
}

/** Load the authorized, client-safe Roles register projection. */
export async function loadRolesPageData(
  filter: RoleDashboardFilter,
): Promise<RolesPageState> {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<ReturnType<typeof loadRolesDashboard>>;
  let companyResult: Awaited<ReturnType<typeof searchActiveRoleCompanies>>;

  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      suppressionActor: {
        authUserId: actor.authUserId,
        memberId: actor.id,
      },
    });
    [result, companyResult] = await Promise.all([
      loadRolesDashboard(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        asOf: new Date(),
        filter,
      }),
      searchActiveRoleCompanies(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        limit: 50,
        query: "",
      }),
    ]);
    await database.close();
  } catch {
    await database?.close().catch(() => undefined);
    return Object.freeze({ status: "unavailable" });
  }

  if (!result.ok || !companyResult.ok) redirect("/not-authorized");

  return Object.freeze({
    status: "ready",
    view: Object.freeze({
      companyOptions: companyResult.companies,
      counts: Object.freeze({ ...result.counts }),
      filter: result.filter,
      rows: Object.freeze(result.rows.map(projectRow)),
    }),
  });
}
