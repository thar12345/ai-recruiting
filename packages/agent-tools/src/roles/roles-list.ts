import {
  loadCompanyIdentityById,
  loadCompanyRoles,
  loadRolesDashboard,
  type LoadRolesDashboardResult,
} from "@provena/application";
import {
  roleDashboardFilters,
  roleLifecycleStatuses,
  roleStatusMatchesDashboardFilter,
  type RoleDashboardFilter,
} from "@provena/domain";
import { z } from "zod";

import { boundedText } from "../bounded-text.ts";
import { companyReadFailures } from "../companies/company-read-failures.ts";
import {
  failureResult,
  type CommandErrorCode,
  type ToolFailure,
} from "../outcome-map.ts";
import { defineAgentTool } from "../runner.ts";

const dashboardFailures = {
  roles_dashboard_forbidden: { code: "actor_forbidden", status: "refused" },
  roles_dashboard_invalid_query: { code: "invalid_input", status: "refused" },
} as const satisfies Record<
  CommandErrorCode<LoadRolesDashboardResult>,
  ToolFailure
>;

/** The list shows no activity counts, so skip the extra read the use case makes. */
const noRoleActivity = () =>
  Promise.resolve({ outcome: "unavailable" } as const);

const maximumModelRows = 15;
const modelTitleLength = 80;
const modelCompanyNameLength = 40;

const input = z.strictObject({
  companyId: z.uuid().nullable(),
  status: z.enum(roleDashboardFilters).nullable(),
});

const company = z.strictObject({
  companyId: z.guid(),
  name: z.string(),
  slug: z.string(),
});
const counts = z.strictObject({
  active: z.int().min(0),
  archived: z.int().min(0),
  draft: z.int().min(0),
});

const output = z.strictObject({
  company: company.nullable(),
  counts,
  roles: z.array(
    z.strictObject({
      assignee: z
        .strictObject({
          displayName: z.string().nullable(),
          memberId: z.guid(),
        })
        .nullable(),
      company,
      health: z
        .strictObject({
          approvalSignal: z.enum(["behind_target", "on_target"]),
          approvedThisWeek: z.int().min(0),
          pendingCount: z.int().min(0),
          pendingSignal: z.enum(["current", "none", "overdue"]),
          weeklyTarget: z.int().min(0),
        })
        .nullable(),
      roleId: z.guid(),
      status: z.enum(roleLifecycleStatuses),
      title: z.string(),
    }),
  ),
  status: z.enum(roleDashboardFilters),
});

const modelOutput = z.strictObject({
  company: z
    .strictObject({
      companyId: z.guid(),
      name: z.string().max(modelTitleLength),
    })
    .nullable(),
  counts,
  roles: z
    .array(
      z.strictObject({
        company: z.string().max(modelCompanyNameLength),
        roleId: z.guid(),
        status: z.enum(roleLifecycleStatuses),
        title: z.string().max(modelTitleLength),
      }),
    )
    .max(maximumModelRows),
  total: z.int().min(0),
  truncated: z.boolean(),
});

export const rolesList = defineAgentTool({
  description:
    "List Roles with their id, title, status and Company. `status` is active (paused included), draft or archived and defaults to active. Give a companyId, or leave it null to use the focused Company, or all Companies when none is focused. `counts` is how many Roles are active, draft and archived.",
  gates: [],
  input,
  modelOutput,
  name: "roles_list",
  output,
  personalData: "none",
  resultKind: "role_list",
  run: async (ctx, request) => {
    const status: RoleDashboardFilter = request.status ?? "active";
    const companyId = request.companyId ?? ctx.scope.companyId;
    const query = { ...ctx.actor };

    if (companyId === null) {
      const dashboard = await loadRolesDashboard(
        {
          loadRoleActivity: noRoleActivity,
          loadRoleDashboard: ctx.ports.loadRoleDashboard,
        },
        {
          ...query,
          asOf: ctx.now(),
          filter: status,
        },
      );
      if (!dashboard.ok) {
        return failureResult(dashboardFailures, dashboard.error.code);
      }
      return {
        data: {
          company: null,
          counts: dashboard.counts,
          roles: dashboard.rows.map((row) => ({
            assignee:
              row.assignee === null
                ? null
                : {
                    displayName: row.assignee.displayName,
                    memberId: row.assignee.memberId,
                  },
            company: row.company,
            health: {
              approvalSignal: row.health.approvalSignal,
              approvedThisWeek: row.health.approvedThisWeek,
              pendingCount: row.health.pendingCount,
              pendingSignal: row.health.pendingSignal,
              weeklyTarget: row.health.weeklyTarget,
            },
            roleId: row.roleId,
            status: row.status,
            title: row.title,
          })),
          status,
        },
        replayed: false,
        status: "ok",
      };
    }

    const identity = await loadCompanyIdentityById(ctx.ports, {
      ...query,
      companyId,
    });
    if (!identity.ok) {
      return failureResult(companyReadFailures, identity.error.code);
    }
    const roles = await loadCompanyRoles(ctx.ports, { ...query, companyId });
    if (!roles.ok) return failureResult(companyReadFailures, roles.error.code);
    const owner = {
      companyId: identity.identity.companyId,
      name: identity.identity.name,
      slug: identity.identity.slug,
    };
    const countFor = (filter: RoleDashboardFilter) =>
      roles.roles.filter((role) =>
        roleStatusMatchesDashboardFilter(role.status, filter),
      ).length;
    return {
      data: {
        company: owner,
        counts: {
          active: countFor("active"),
          archived: countFor("archived"),
          draft: countFor("draft"),
        },
        roles: roles.roles
          .filter((role) =>
            roleStatusMatchesDashboardFilter(role.status, status),
          )
          .map((role) => ({
            assignee: null,
            company: owner,
            health: null,
            roleId: role.roleId,
            status: role.status,
            title: role.title,
          })),
        status,
      },
      replayed: false,
      status: "ok",
    };
  },
  scope: "none",
  targets: (request) => ({ companyId: request.companyId, roleId: null }),
  tier: "read",
  toModel: (data) => ({
    company:
      data.company === null
        ? null
        : {
            companyId: data.company.companyId,
            name: boundedText(data.company.name, modelTitleLength),
          },
    counts: data.counts,
    roles: data.roles.slice(0, maximumModelRows).map((role) => ({
      company: boundedText(role.company.name, modelCompanyNameLength),
      roleId: role.roleId,
      status: role.status,
      title: boundedText(role.title, modelTitleLength),
    })),
    total: data.roles.length,
    truncated: data.roles.length > maximumModelRows,
  }),
  version: 1,
});
