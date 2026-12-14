import {
  projectRoleHealthSignals,
  normalizeRoleHiringManager,
  normalizeRoleSchedulingUrl,
  roleDashboardFilters,
  type RoleDashboardFilter,
  type RoleHealthFacts,
  type RoleLifecycleStatus,
} from "@provena/domain";

export type RoleDashboardActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type RoleDashboardCounts = Readonly<{
  active: number;
  archived: number;
  draft: number;
}>;

export type StoredRoleDashboardRow = Readonly<{
  assignee: Readonly<{
    displayName: string | null;
    email: string;
    memberId: string;
  }> | null;
  company: Readonly<{
    companyId: string;
    name: string;
    slug: string;
  }>;
  health: RoleHealthFacts;
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

export type RoleActivityFact = Readonly<{
  contactedCount: number;
  inSequenceCount: number;
  roleId: string;
}>;

export type RoleActivitySnapshot =
  | Readonly<{
      availability: "available";
      contactedCount: number;
      inSequenceCount: number;
    }>
  | Readonly<{ availability: "unavailable" }>;

export type RoleDashboardRow = Readonly<{
  activity: RoleActivitySnapshot;
  assignee: StoredRoleDashboardRow["assignee"];
  company: StoredRoleDashboardRow["company"];
  health: RoleHealthFacts &
    Readonly<{
      approvalSignal: "behind_target" | "on_target";
      pendingSignal: "current" | "none" | "overdue";
    }>;
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

export type RoleIdentity = Readonly<{
  company: Readonly<{
    companyId: string;
    name: string;
    slug: string;
  }>;
  setup: Readonly<{
    hiringManagerEmail: string | null;
    hiringManagerName: string | null;
    jobDescription: Readonly<{
      sourceKind: "pasted_text" | "uploaded_file" | "url";
      sourceUrl: string | null;
      versionId: string;
    }> | null;
    schedulingUrl: string | null;
    slackChannelConfigured: boolean;
    weeklyApprovalTarget: number;
  }>;
  roleId: string;
  status: RoleLifecycleStatus;
  title: string;
}>;

export type RoleCompanyOption = Readonly<{
  companyId: string;
  /** Version of the Member-uploaded logo, or null when none was uploaded. */
  logoVersion: string | null;
  name: string;
  primaryDomain: string | null;
  slug: string;
}>;

export type LoadRoleDashboardPortResult =
  | Readonly<{
      counts: RoleDashboardCounts;
      outcome: "loaded";
      rows: readonly StoredRoleDashboardRow[];
    }>
  | Readonly<{ outcome: "actor_forbidden" }>;

export type LoadRoleActivityPortResult =
  | Readonly<{
      facts: readonly RoleActivityFact[];
      outcome: "loaded";
    }>
  | Readonly<{ outcome: "actor_forbidden" | "unavailable" }>;

export type LoadRoleIdentityPortResult =
  | Readonly<{ identity: RoleIdentity; outcome: "loaded" }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "not_found" }>;

export type SearchRoleCompaniesPortResult =
  | Readonly<{
      companies: readonly RoleCompanyOption[];
      outcome: "loaded";
    }>
  | Readonly<{ outcome: "actor_forbidden" }>;

export type ArchiveRoleCommand = RoleDashboardActor &
  Readonly<{ correlationId: string; roleId: string }>;

export type ArchiveRoleResult =
  | Readonly<{ outcome: "archived"; releasedInboxCount: number }>
  | Readonly<{
      outcome:
        | "already_archived"
        | "outreach_in_flight"
        | "intro_send_in_flight"
        | "not_found"
        | "invalid_request"
        | "actor_forbidden";
    }>;

export type UpdateRoleHiringManagerCommand = RoleDashboardActor &
  Readonly<{
    correlationId: string;
    expectedHiringManagerEmail: string | null;
    expectedHiringManagerName: string | null;
    hiringManagerEmail: string | null;
    hiringManagerName: string | null;
    roleId: string;
  }>;

export type UpdateRoleHiringManagerResult = Readonly<{
  outcome:
    | "updated"
    | "actor_forbidden"
    | "not_found"
    | "conflict"
    | "invalid_request";
}>;

export interface RoleDashboardPort {
  readonly archiveRole: (
    command: ArchiveRoleCommand,
  ) => Promise<ArchiveRoleResult>;
  readonly updateRoleSchedulingUrl: (
    command: RoleDashboardActor &
      Readonly<{
        roleId: string;
        expectedSchedulingUrl: string | null;
        schedulingUrl: string;
        correlationId: string;
      }>,
  ) => Promise<
    Readonly<{
      outcome:
        | "updated"
        | "actor_forbidden"
        | "not_found"
        | "conflict"
        | "invalid_request";
    }>
  >;
  readonly updateRoleHiringManager: (
    command: UpdateRoleHiringManagerCommand,
  ) => Promise<UpdateRoleHiringManagerResult>;
  readonly loadRoleActivity: (
    query: RoleDashboardActor &
      Readonly<{ asOf: Date; roleIds: readonly string[] }>,
  ) => Promise<LoadRoleActivityPortResult>;
  readonly loadRoleDashboard: (
    query: RoleDashboardActor &
      Readonly<{ asOf: Date; filter: RoleDashboardFilter }>,
  ) => Promise<LoadRoleDashboardPortResult>;
  readonly loadRoleIdentity: (
    query: RoleDashboardActor & Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleIdentityPortResult>;
  readonly searchActiveRoleCompanies: (
    query: RoleDashboardActor & Readonly<{ limit: number; query: string }>,
  ) => Promise<SearchRoleCompaniesPortResult>;
}

export async function updateRoleSchedulingUrl(
  port: RoleDashboardPort,
  command: RoleDashboardActor &
    Readonly<{
      roleId: string;
      expectedSchedulingUrl: string | null;
      schedulingUrl: string;
      correlationId: string;
    }>,
): Promise<
  Readonly<{
    outcome:
      | "updated"
      | "actor_forbidden"
      | "not_found"
      | "conflict"
      | "invalid_request";
  }>
> {
  const normalized = normalizeRoleSchedulingUrl(command.schedulingUrl);
  if (!normalized.ok || normalized.value === null) {
    return Object.freeze({ outcome: "invalid_request" });
  }
  return port.updateRoleSchedulingUrl({
    ...command,
    schedulingUrl: normalized.value,
  });
}

/** Set, change or clear a Role's hiring manager after intake, by intake's rules. */
export async function updateRoleHiringManager(
  port: Pick<RoleDashboardPort, "updateRoleHiringManager">,
  command: UpdateRoleHiringManagerCommand,
): Promise<UpdateRoleHiringManagerResult> {
  const normalized = normalizeRoleHiringManager(command);
  if (!normalized.ok) return Object.freeze({ outcome: "invalid_request" });
  return port.updateRoleHiringManager({
    ...command,
    hiringManagerEmail: normalized.value.hiringManagerEmail,
    hiringManagerName: normalized.value.hiringManagerName,
  });
}

export async function archiveRole(
  port: Pick<RoleDashboardPort, "archiveRole">,
  command: ArchiveRoleCommand,
): Promise<ArchiveRoleResult> {
  return port.archiveRole(command);
}

export type RoleDashboardForbidden = Readonly<{
  code: "roles_dashboard_forbidden";
  kind: "forbidden";
}>;

export type RoleDashboardInvalidQuery = Readonly<{
  code: "roles_dashboard_invalid_query";
  kind: "validation";
}>;

export type LoadRolesDashboardResult =
  | Readonly<{
      asOf: Date;
      counts: RoleDashboardCounts;
      filter: RoleDashboardFilter;
      ok: true;
      rows: readonly RoleDashboardRow[];
    }>
  | Readonly<{
      error: RoleDashboardForbidden | RoleDashboardInvalidQuery;
      ok: false;
    }>;

export type LoadRoleIdentityResult =
  | Readonly<{ identity: RoleIdentity; ok: true }>
  | Readonly<{
      error:
        | RoleDashboardForbidden
        | Readonly<{ code: "role_not_found"; kind: "not_found" }>;
      ok: false;
    }>;

export type SearchActiveRoleCompaniesResult =
  | Readonly<{ companies: readonly RoleCompanyOption[]; ok: true }>
  | Readonly<{
      error:
        | RoleDashboardForbidden
        | Readonly<{
            code: "role_company_search_invalid_query";
            kind: "validation";
          }>;
      ok: false;
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const maximumCompanySearchLength = 200;
const maximumCompanySearchLimit = 50;

const forbidden = Object.freeze({
  code: "roles_dashboard_forbidden",
  kind: "forbidden",
} as const satisfies RoleDashboardForbidden);

function isActorValid(actor: RoleDashboardActor): boolean {
  return (
    typeof actor.actorAuthUserId === "string" &&
    typeof actor.actorMemberId === "string" &&
    canonicalUuidPattern.test(actor.actorAuthUserId) &&
    canonicalUuidPattern.test(actor.actorMemberId)
  );
}

/**
 * Load the A-owned Role facts first, then ask the optional B-owned activity
 * port for enrichment. Until that contract is installed, or whenever it is
 * unavailable, only those two operands degrade; the use case never fabricates
 * a zero or hides a base dashboard failure.
 */
export async function loadRolesDashboard(
  roles: Pick<RoleDashboardPort, "loadRoleActivity" | "loadRoleDashboard">,
  query: RoleDashboardActor &
    Readonly<{ asOf: Date; filter: RoleDashboardFilter }>,
): Promise<LoadRolesDashboardResult> {
  if (!isActorValid(query)) {
    return Object.freeze({ error: forbidden, ok: false });
  }
  if (
    !(query.asOf instanceof Date) ||
    Number.isNaN(query.asOf.getTime()) ||
    !roleDashboardFilters.includes(query.filter)
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "roles_dashboard_invalid_query",
        kind: "validation",
      }),
      ok: false,
    });
  }

  const dashboard = await roles.loadRoleDashboard(query);
  if (dashboard.outcome === "actor_forbidden") {
    return Object.freeze({ error: forbidden, ok: false });
  }

  let activity: LoadRoleActivityPortResult = Object.freeze({
    outcome: "unavailable",
  });
  if (dashboard.rows.length > 0) {
    try {
      activity = await roles.loadRoleActivity({
        actorAuthUserId: query.actorAuthUserId,
        actorMemberId: query.actorMemberId,
        asOf: query.asOf,
        roleIds: Object.freeze(dashboard.rows.map((row) => row.roleId)),
      });
    } catch {
      // This optional B-owned read has a first-class unavailable state.
    }
  } else {
    activity = Object.freeze({ facts: Object.freeze([]), outcome: "loaded" });
  }

  if (activity.outcome === "actor_forbidden") {
    return Object.freeze({ error: forbidden, ok: false });
  }

  const activityByRole = new Map(
    activity.outcome === "loaded"
      ? activity.facts.map((fact) => [fact.roleId, fact] as const)
      : [],
  );

  const rows = dashboard.rows.map((row): RoleDashboardRow => {
    const fact = activityByRole.get(row.roleId);
    const signals = projectRoleHealthSignals(row.health);
    return Object.freeze({
      activity:
        fact === undefined
          ? Object.freeze({ availability: "unavailable" as const })
          : Object.freeze({
              availability: "available" as const,
              contactedCount: fact.contactedCount,
              inSequenceCount: fact.inSequenceCount,
            }),
      assignee: row.assignee,
      company: row.company,
      health: Object.freeze({ ...row.health, ...signals }),
      roleId: row.roleId,
      status: row.status,
      title: row.title,
    });
  });

  return Object.freeze({
    asOf: new Date(query.asOf.getTime()),
    counts: dashboard.counts,
    filter: query.filter,
    ok: true,
    rows: Object.freeze(rows),
  });
}

export async function loadRoleIdentity(
  roles: Pick<RoleDashboardPort, "loadRoleIdentity">,
  query: RoleDashboardActor & Readonly<{ roleId: string }>,
): Promise<LoadRoleIdentityResult> {
  if (!isActorValid(query)) {
    return Object.freeze({ error: forbidden, ok: false });
  }
  if (
    typeof query.roleId !== "string" ||
    !canonicalUuidPattern.test(query.roleId)
  ) {
    return Object.freeze({
      error: Object.freeze({ code: "role_not_found", kind: "not_found" }),
      ok: false,
    });
  }

  const result = await roles.loadRoleIdentity(query);
  if (result.outcome === "actor_forbidden") {
    return Object.freeze({ error: forbidden, ok: false });
  }
  if (result.outcome === "not_found") {
    return Object.freeze({
      error: Object.freeze({ code: "role_not_found", kind: "not_found" }),
      ok: false,
    });
  }
  return Object.freeze({ identity: result.identity, ok: true });
}

export async function searchActiveRoleCompanies(
  roles: Pick<RoleDashboardPort, "searchActiveRoleCompanies">,
  query: RoleDashboardActor & Readonly<{ limit: number; query: string }>,
): Promise<SearchActiveRoleCompaniesResult> {
  if (!isActorValid(query)) {
    return Object.freeze({ error: forbidden, ok: false });
  }
  if (typeof query.query !== "string") {
    return Object.freeze({
      error: Object.freeze({
        code: "role_company_search_invalid_query",
        kind: "validation",
      }),
      ok: false,
    });
  }
  const normalizedQuery = query.query.trim();
  if (
    !Number.isSafeInteger(query.limit) ||
    query.limit < 1 ||
    query.limit > maximumCompanySearchLimit ||
    normalizedQuery.length > maximumCompanySearchLength
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_company_search_invalid_query",
        kind: "validation",
      }),
      ok: false,
    });
  }

  const result = await roles.searchActiveRoleCompanies({
    actorAuthUserId: query.actorAuthUserId,
    actorMemberId: query.actorMemberId,
    limit: query.limit,
    query: normalizedQuery,
  });
  return result.outcome === "actor_forbidden"
    ? Object.freeze({ error: forbidden, ok: false })
    : Object.freeze({ companies: result.companies, ok: true });
}
