import { rethrowLinkedInControlInventoryIncomplete } from "./linkedin-control-errors.ts";
import type {
  LoadRoleDashboardPortResult,
  LoadRoleIdentityPortResult,
  RoleCompanyOption,
  RoleDashboardCounts,
  RoleDashboardPort,
  RoleIdentity,
  RoleContactCountsPort,
  SearchRoleCompaniesPortResult,
  StoredRoleDashboardRow,
} from "@provena/application";
import {
  roleDashboardFilters,
  roleLifecycleStatuses,
  roleStatusMatchesDashboardFilter,
  type RoleDashboardFilter,
  type RoleLifecycleStatus,
} from "@provena/domain";

export type RoleDashboardQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type RoleDashboardErrorFactory = () => Error;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const uuidInputPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maximumCompanySearchLength = 200;
const maximumCompanySearchLimit = 50;
const maximumDashboardRows = 100;
const filters: ReadonlySet<string> = new Set(roleDashboardFilters);
const statuses: ReadonlySet<string> = new Set(roleLifecycleStatuses);

const dashboardResultKeys = Object.freeze([
  "activeCount",
  "approvedThisWeek",
  "archivedCount",
  "assigneeDisplayName",
  "assigneeEmail",
  "assigneeMemberId",
  "companyId",
  "companyName",
  "companySlug",
  "draftCount",
  "oldestPendingBusinessDays",
  "outcome",
  "pendingCount",
  "roleId",
  "roleStatus",
  "roleTitle",
  "totalSubmitted",
  "weeklyTarget",
] as const);
const identityResultKeys = Object.freeze([
  "companyId",
  "companyName",
  "companySlug",
  "hiringManagerEmail",
  "hiringManagerName",
  "jobDescriptionSourceKind",
  "jobDescriptionSourceUrl",
  "jobDescriptionVersionId",
  "outcome",
  "roleId",
  "roleStatus",
  "roleTitle",
  "schedulingUrl",
  "slackChannelConfigured",
  "weeklyApprovalTarget",
] as const);
const companyResultKeys = Object.freeze([
  "companyId",
  "companyName",
  "companySlug",
  "logoVersion",
  "outcome",
  "primaryDomain",
] as const);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Readonly<Record<string, unknown>>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

function exactRows(
  value: unknown,
  keys: readonly string[],
): readonly Readonly<Record<string, unknown>>[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const result: Readonly<Record<string, unknown>>[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || !hasExactKeys(entry, keys)) return null;
    result.push(entry);
  }
  return result;
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && uuidInputPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function readCanonicalUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value
    : null;
}

function readLogoVersion(value: unknown): string | null {
  return typeof value === "string" && /^(0|[1-9]\d{0,17})$/u.test(value)
    ? value
    : null;
}

function readText(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function readCount(value: unknown): number | null {
  let parsed: number | null = null;
  if (typeof value === "bigint") {
    parsed = value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
  } else if (typeof value === "number" && Number.isSafeInteger(value)) {
    parsed = value;
  } else if (typeof value === "string" && /^\d+$/u.test(value)) {
    const candidate = Number(value);
    parsed = Number.isSafeInteger(candidate) ? candidate : null;
  }
  return parsed !== null && parsed >= 0 ? parsed : null;
}

function readPositiveSmallInt(value: unknown): number | null {
  const parsed = readCount(value);
  return parsed !== null && parsed >= 1 && parsed <= 50 ? parsed : null;
}

function readNullableBusinessDays(value: unknown): number | null | undefined {
  if (value === null) return null;
  const parsed = readCount(value);
  return parsed === null ? undefined : parsed;
}

function readStatus(value: unknown): RoleLifecycleStatus | null {
  return typeof value === "string" && statuses.has(value)
    ? (value as RoleLifecycleStatus)
    : null;
}

function normalizeActor(actor: {
  actorAuthUserId: string;
  actorMemberId: string;
}): Readonly<{ actorAuthUserId: string; actorMemberId: string }> | null {
  const actorAuthUserId = normalizeUuid(actor.actorAuthUserId);
  const actorMemberId = normalizeUuid(actor.actorMemberId);
  return actorAuthUserId === null || actorMemberId === null
    ? null
    : Object.freeze({ actorAuthUserId, actorMemberId });
}

function mapDashboard(
  value: unknown,
  filter: RoleDashboardFilter,
): LoadRoleDashboardPortResult {
  const rows = exactRows(value, dashboardResultKeys);
  if (rows === null || rows.length > maximumDashboardRows) {
    throw new Error("Invalid Role dashboard result.");
  }

  const first = rows[0];
  if (first?.outcome === "actor_forbidden") {
    if (
      rows.length !== 1 ||
      Object.entries(first).some(([key, entry]) =>
        key === "outcome" ? entry !== "actor_forbidden" : entry !== null,
      )
    ) {
      throw new Error("Invalid Role dashboard result.");
    }
    return Object.freeze({ outcome: "actor_forbidden" });
  }
  if (first?.outcome !== "loaded") {
    throw new Error("Invalid Role dashboard result.");
  }

  const counts: RoleDashboardCounts = Object.freeze({
    active: readCount(first.activeCount) ?? -1,
    archived: readCount(first.archivedCount) ?? -1,
    draft: readCount(first.draftCount) ?? -1,
  });
  if (counts.active < 0 || counts.archived < 0 || counts.draft < 0) {
    throw new Error("Invalid Role dashboard result.");
  }

  const mapped: StoredRoleDashboardRow[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (
      row.outcome !== "loaded" ||
      readCount(row.activeCount) !== counts.active ||
      readCount(row.archivedCount) !== counts.archived ||
      readCount(row.draftCount) !== counts.draft
    ) {
      throw new Error("Invalid Role dashboard result.");
    }

    if (row.roleId === null) {
      if (
        rows.length !== 1 ||
        Object.entries(row).some(([key, entry]) =>
          key === "outcome" ||
          key === "activeCount" ||
          key === "archivedCount" ||
          key === "draftCount"
            ? false
            : entry !== null,
        )
      ) {
        throw new Error("Invalid Role dashboard result.");
      }
      continue;
    }

    const roleId = readCanonicalUuid(row.roleId);
    const title = readText(row.roleTitle);
    const status = readStatus(row.roleStatus);
    const companyId = readCanonicalUuid(row.companyId);
    const companyName = readText(row.companyName);
    const companySlug = readText(row.companySlug);
    const weeklyTarget = readPositiveSmallInt(row.weeklyTarget);
    const approvedThisWeek = readCount(row.approvedThisWeek);
    const totalSubmitted = readCount(row.totalSubmitted);
    const pendingCount = readCount(row.pendingCount);
    const oldestPendingBusinessDays = readNullableBusinessDays(
      row.oldestPendingBusinessDays,
    );
    if (
      roleId === null ||
      seen.has(roleId) ||
      title === null ||
      status === null ||
      !roleStatusMatchesDashboardFilter(status, filter) ||
      companyId === null ||
      companyName === null ||
      companySlug === null ||
      weeklyTarget === null ||
      approvedThisWeek === null ||
      totalSubmitted === null ||
      pendingCount === null ||
      oldestPendingBusinessDays === undefined ||
      (pendingCount === 0 && oldestPendingBusinessDays !== null) ||
      (pendingCount > 0 && oldestPendingBusinessDays === null)
    ) {
      throw new Error("Invalid Role dashboard result.");
    }

    const assigneeMemberId = readCanonicalUuid(row.assigneeMemberId);
    const assigneeEmail = readText(row.assigneeEmail);
    const assigneeDisplayName =
      row.assigneeDisplayName === null
        ? null
        : readText(row.assigneeDisplayName);
    if (
      (row.assigneeMemberId === null &&
        (row.assigneeEmail !== null || row.assigneeDisplayName !== null)) ||
      (row.assigneeMemberId !== null &&
        (assigneeMemberId === null ||
          assigneeEmail === null ||
          (row.assigneeDisplayName !== null && assigneeDisplayName === null)))
    ) {
      throw new Error("Invalid Role dashboard result.");
    }

    seen.add(roleId);
    mapped.push(
      Object.freeze({
        assignee:
          assigneeMemberId === null || assigneeEmail === null
            ? null
            : Object.freeze({
                displayName: assigneeDisplayName,
                email: assigneeEmail,
                memberId: assigneeMemberId,
              }),
        company: Object.freeze({
          companyId,
          name: companyName,
          slug: companySlug,
        }),
        health: Object.freeze({
          approvedThisWeek,
          oldestPendingBusinessDays,
          pendingCount,
          totalSubmitted,
          weeklyTarget,
        }),
        roleId,
        status,
        title,
      }),
    );
  }

  return Object.freeze({
    counts,
    outcome: "loaded",
    rows: Object.freeze(mapped),
  });
}

function mapIdentity(
  value: unknown,
  requestedRoleId: string,
): LoadRoleIdentityPortResult {
  const rows = exactRows(value, identityResultKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Role identity result.");
  }
  const row = rows[0];
  if (row?.outcome === "actor_forbidden" || row?.outcome === "not_found") {
    if (
      Object.entries(row).some(([key, entry]) =>
        key === "outcome" ? false : entry !== null,
      )
    ) {
      throw new Error("Invalid Role identity result.");
    }
    return Object.freeze({ outcome: row.outcome });
  }
  if (row?.outcome !== "loaded") {
    throw new Error("Invalid Role identity result.");
  }

  const roleId = readCanonicalUuid(row.roleId);
  const title = readText(row.roleTitle);
  const status = readStatus(row.roleStatus);
  const companyId = readCanonicalUuid(row.companyId);
  const companyName = readText(row.companyName);
  const companySlug = readText(row.companySlug);
  const hiringManagerName = readText(row.hiringManagerName);
  const hiringManagerEmail = readText(row.hiringManagerEmail);
  const weeklyApprovalTarget = readPositiveSmallInt(row.weeklyApprovalTarget);
  const schedulingUrl =
    row.schedulingUrl === null ? null : readText(row.schedulingUrl);
  const slackChannelConfigured = row.slackChannelConfigured;
  const jobDescriptionVersionId =
    row.jobDescriptionVersionId === null
      ? null
      : readCanonicalUuid(row.jobDescriptionVersionId);
  const jobDescriptionSourceKind = row.jobDescriptionSourceKind;
  const jobDescriptionSourceUrl =
    row.jobDescriptionSourceUrl === null
      ? null
      : readText(row.jobDescriptionSourceUrl);
  if (
    roleId === null ||
    roleId !== requestedRoleId ||
    title === null ||
    status === null ||
    companyId === null ||
    companyName === null ||
    companySlug === null ||
    (row.hiringManagerName !== null && hiringManagerName === null) ||
    (row.hiringManagerEmail !== null && hiringManagerEmail === null) ||
    weeklyApprovalTarget === null ||
    (schedulingUrl !== null && !schedulingUrl.startsWith("https://")) ||
    typeof slackChannelConfigured !== "boolean" ||
    (jobDescriptionVersionId === null) !==
      (jobDescriptionSourceKind === null) ||
    (jobDescriptionSourceKind !== null &&
      jobDescriptionSourceKind !== "url" &&
      jobDescriptionSourceKind !== "uploaded_file" &&
      jobDescriptionSourceKind !== "pasted_text") ||
    (jobDescriptionSourceKind === "url" && jobDescriptionSourceUrl === null) ||
    (jobDescriptionSourceKind !== "url" && jobDescriptionSourceUrl !== null)
  ) {
    throw new Error("Invalid Role identity result.");
  }
  const identity: RoleIdentity = Object.freeze({
    company: Object.freeze({ companyId, name: companyName, slug: companySlug }),
    setup: Object.freeze({
      hiringManagerEmail,
      hiringManagerName,
      jobDescription:
        jobDescriptionVersionId === null
          ? null
          : Object.freeze({
              sourceKind: jobDescriptionSourceKind as
                "pasted_text" | "uploaded_file" | "url",
              sourceUrl: jobDescriptionSourceUrl,
              versionId: jobDescriptionVersionId,
            }),
      schedulingUrl,
      slackChannelConfigured,
      weeklyApprovalTarget,
    }),
    roleId,
    status,
    title,
  });
  return Object.freeze({ identity, outcome: "loaded" });
}

function mapCompanies(
  value: unknown,
  requestedLimit: number,
): SearchRoleCompaniesPortResult {
  const rows = exactRows(value, companyResultKeys);
  if (rows === null || rows.length > maximumCompanySearchLimit) {
    throw new Error("Invalid Role Company search result.");
  }
  const first = rows[0];
  if (first?.outcome === "actor_forbidden") {
    if (
      rows.length !== 1 ||
      first.companyId !== null ||
      first.companyName !== null ||
      first.companySlug !== null ||
      first.logoVersion !== null ||
      first.primaryDomain !== null
    ) {
      throw new Error("Invalid Role Company search result.");
    }
    return Object.freeze({ outcome: "actor_forbidden" });
  }
  if (first?.outcome !== "loaded") {
    throw new Error("Invalid Role Company search result.");
  }

  const companies: RoleCompanyOption[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.outcome !== "loaded") {
      throw new Error("Invalid Role Company search result.");
    }
    if (row.companyId === null) {
      if (
        rows.length !== 1 ||
        row.companyName !== null ||
        row.companySlug !== null ||
        row.logoVersion !== null ||
        row.primaryDomain !== null
      ) {
        throw new Error("Invalid Role Company search result.");
      }
      continue;
    }
    const companyId = readCanonicalUuid(row.companyId);
    const name = readText(row.companyName);
    const slug = readText(row.companySlug);
    const primaryDomain =
      row.primaryDomain === null ? null : readText(row.primaryDomain);
    const logoVersion =
      row.logoVersion === null ? null : readLogoVersion(row.logoVersion);
    if (
      companyId === null ||
      seen.has(companyId) ||
      name === null ||
      slug === null ||
      (row.primaryDomain !== null && primaryDomain === null) ||
      (row.logoVersion !== null && logoVersion === null)
    ) {
      throw new Error("Invalid Role Company search result.");
    }
    seen.add(companyId);
    companies.push(
      Object.freeze({ companyId, logoVersion, name, primaryDomain, slug }),
    );
  }
  if (companies.length > requestedLimit) {
    throw new Error("Invalid Role Company search result.");
  }
  return Object.freeze({
    companies: Object.freeze(companies),
    outcome: "loaded",
  });
}

export function createRoleDashboardRepository(
  execute: RoleDashboardQueryExecutor,
  createError: RoleDashboardErrorFactory,
  roleContactCounts?: RoleContactCountsPort,
): RoleDashboardPort {
  return Object.freeze({
    archiveRole: async (command) => {
      try {
        const actor = normalizeActor(command);
        const roleId = normalizeUuid(command.roleId);
        const correlationId = normalizeUuid(command.correlationId);
        if (actor === null || roleId === null || correlationId === null) {
          throw new Error("Invalid Role archive command.");
        }
        const rows = await execute`
          select archived.outcome, archived.released_inbox_count
          from private.archive_role(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid
          ) as archived
        `;
        const row = exactRows(rows, ["outcome", "released_inbox_count"]);
        const outcome = row?.length === 1 ? row[0]?.outcome : null;
        const releasedInboxCount =
          row?.length === 1 ? row[0]?.released_inbox_count : null;
        if (
          typeof releasedInboxCount !== "number" ||
          !Number.isSafeInteger(releasedInboxCount) ||
          releasedInboxCount < 0
        ) {
          throw new Error("Invalid Role archive result.");
        }
        if (outcome === "archived") {
          return Object.freeze({
            outcome,
            releasedInboxCount,
          });
        }
        if (
          releasedInboxCount === 0 &&
          (outcome === "already_archived" ||
            outcome === "outreach_in_flight" ||
            outcome === "intro_send_in_flight" ||
            outcome === "not_found" ||
            outcome === "invalid_request" ||
            outcome === "actor_forbidden")
        ) {
          return Object.freeze({ outcome });
        }
        throw new Error("Invalid Role archive result.");
      } catch (error) {
        rethrowLinkedInControlInventoryIncomplete(error);
        throw createError();
      }
    },
    updateRoleSchedulingUrl: async (command) => {
      try {
        const actor = normalizeActor(command);
        const roleId = normalizeUuid(command.roleId);
        const correlationId = normalizeUuid(command.correlationId);
        if (
          actor === null ||
          roleId === null ||
          correlationId === null ||
          (command.expectedSchedulingUrl !== null &&
            typeof command.expectedSchedulingUrl !== "string") ||
          typeof command.schedulingUrl !== "string"
        ) {
          throw new Error("Invalid Role scheduling command.");
        }
        const rows = await execute`
          select changed.outcome
          from private.update_role_scheduling_url(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.expectedSchedulingUrl}::pg_catalog.text,
            ${command.schedulingUrl}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as changed
        `;
        const row = exactRows(rows, ["outcome"]);
        const outcome = row?.length === 1 ? row[0]?.outcome : null;
        if (
          outcome !== "updated" &&
          outcome !== "actor_forbidden" &&
          outcome !== "not_found" &&
          outcome !== "conflict" &&
          outcome !== "invalid_request"
        ) {
          throw new Error("Invalid Role scheduling result.");
        }
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
    updateRoleHiringManager: async (command) => {
      try {
        const actor = normalizeActor(command);
        const roleId = normalizeUuid(command.roleId);
        const correlationId = normalizeUuid(command.correlationId);
        if (
          actor === null ||
          roleId === null ||
          correlationId === null ||
          !isNullableString(command.expectedHiringManagerName) ||
          !isNullableString(command.expectedHiringManagerEmail) ||
          !isNullableString(command.hiringManagerName) ||
          !isNullableString(command.hiringManagerEmail)
        ) {
          throw new Error("Invalid Role hiring manager command.");
        }
        const rows = await execute`
          select changed.outcome
          from private.update_role_hiring_manager(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.expectedHiringManagerName}::pg_catalog.text,
            ${command.expectedHiringManagerEmail}::pg_catalog.text,
            ${command.hiringManagerName}::pg_catalog.text,
            ${command.hiringManagerEmail}::pg_catalog.text,
            ${correlationId}::pg_catalog.uuid
          ) as changed
        `;
        const row = exactRows(rows, ["outcome"]);
        const outcome = row?.length === 1 ? row[0]?.outcome : null;
        if (
          outcome !== "updated" &&
          outcome !== "actor_forbidden" &&
          outcome !== "not_found" &&
          outcome !== "conflict" &&
          outcome !== "invalid_request"
        ) {
          throw new Error("Invalid Role hiring manager result.");
        }
        return Object.freeze({ outcome });
      } catch {
        throw createError();
      }
    },
    loadRoleActivity: async (query) => {
      const actor = normalizeActor(query);
      if (
        actor === null ||
        !(query.asOf instanceof Date) ||
        Number.isNaN(query.asOf.getTime()) ||
        !Array.isArray(query.roleIds) ||
        query.roleIds.length > maximumDashboardRows ||
        roleContactCounts === undefined
      ) {
        return Object.freeze({ outcome: "unavailable" as const });
      }
      const roleIds: string[] = [];
      const seen = new Set<string>();
      for (const roleIdInput of query.roleIds) {
        const roleId = normalizeUuid(roleIdInput);
        if (roleId === null || seen.has(roleId)) {
          return Object.freeze({ outcome: "unavailable" as const });
        }
        seen.add(roleId);
        roleIds.push(roleId);
      }
      const facts = [];
      for (const roleId of roleIds) {
        try {
          const counts = await roleContactCounts.loadRoleContactCounts({
            ...actor,
            roleId,
          });
          if (counts !== null && counts.roleId === roleId) {
            facts.push(Object.freeze(counts));
          }
        } catch {
          // Each Role's optional M13 activity cells fail independently.
        }
      }
      return Object.freeze({
        facts: Object.freeze(facts),
        outcome: "loaded" as const,
      });
    },
    loadRoleDashboard: async (query) => {
      try {
        const actor = normalizeActor(query);
        if (
          actor === null ||
          !(query.asOf instanceof Date) ||
          Number.isNaN(query.asOf.getTime()) ||
          !filters.has(query.filter)
        ) {
          throw new Error("Invalid Role dashboard query.");
        }
        const result = await execute`
          select
            loaded.outcome,
            loaded.active_count as "activeCount",
            loaded.draft_count as "draftCount",
            loaded.archived_count as "archivedCount",
            loaded.role_id as "roleId",
            loaded.role_title as "roleTitle",
            loaded.role_status as "roleStatus",
            loaded.company_id as "companyId",
            loaded.company_name as "companyName",
            loaded.company_slug as "companySlug",
            loaded.assignee_member_id as "assigneeMemberId",
            loaded.assignee_display_name as "assigneeDisplayName",
            loaded.assignee_email as "assigneeEmail",
            loaded.weekly_target as "weeklyTarget",
            loaded.approved_this_week as "approvedThisWeek",
            loaded.total_submitted as "totalSubmitted",
            loaded.pending_count as "pendingCount",
            loaded.oldest_pending_business_days as "oldestPendingBusinessDays"
          from private.load_roles_dashboard(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${query.filter}::pg_catalog.text,
            ${query.asOf}::pg_catalog.timestamptz
          ) as loaded
        `;
        return mapDashboard(result, query.filter);
      } catch {
        throw createError();
      }
    },
    loadRoleIdentity: async (query) => {
      try {
        const actor = normalizeActor(query);
        const roleId = normalizeUuid(query.roleId);
        if (actor === null || roleId === null) {
          throw new Error("Invalid Role identity query.");
        }
        const result = await execute`
          select
            loaded.outcome,
            loaded.role_id as "roleId",
            loaded.role_title as "roleTitle",
            loaded.role_status as "roleStatus",
            loaded.company_id as "companyId",
            loaded.company_name as "companyName",
            loaded.company_slug as "companySlug",
            loaded.hiring_manager_name as "hiringManagerName",
            loaded.hiring_manager_email as "hiringManagerEmail",
            loaded.scheduling_url as "schedulingUrl",
            loaded.weekly_approval_target as "weeklyApprovalTarget",
            loaded.slack_channel_configured as "slackChannelConfigured",
            loaded.job_description_version_id as "jobDescriptionVersionId",
            loaded.job_description_source_kind as "jobDescriptionSourceKind",
            loaded.job_description_source_url as "jobDescriptionSourceUrl"
          from private.load_role_identity(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid
          ) as loaded
        `;
        return mapIdentity(result, roleId);
      } catch {
        throw createError();
      }
    },
    searchActiveRoleCompanies: async (query) => {
      try {
        const actor = normalizeActor(query);
        const normalizedQuery = query.query.trim();
        if (
          actor === null ||
          !Number.isSafeInteger(query.limit) ||
          query.limit < 1 ||
          query.limit > maximumCompanySearchLimit ||
          normalizedQuery.length > maximumCompanySearchLength
        ) {
          throw new Error("Invalid Role Company search query.");
        }
        const result = await execute`
          select
            loaded.outcome,
            loaded.company_id as "companyId",
            loaded.company_name as "companyName",
            loaded.company_slug as "companySlug",
            loaded.primary_domain as "primaryDomain",
            loaded.logo_version::pg_catalog.text as "logoVersion"
          from private.search_active_role_companies(
            ${actor.actorMemberId}::pg_catalog.uuid,
            ${actor.actorAuthUserId}::pg_catalog.uuid,
            ${normalizedQuery}::pg_catalog.text,
            ${query.limit}::pg_catalog.int4
          ) as loaded
        `;
        return mapCompanies(result, query.limit);
      } catch {
        throw createError();
      }
    },
  } satisfies RoleDashboardPort);
}
