import { randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWebDatabaseUrl } from "../../../scripts/local/environment.js";

const fixtureFailureMessage = "Synthetic Roles dashboard fixture setup failed.";
const dayInMilliseconds = 86_400_000;

type RoleStatus = "active" | "archived" | "draft" | "paused";

export type StoredRoleFixture = Readonly<{
  companyName: string;
  companySlug: string;
  roleId: string;
  roleTitle: string;
}>;

export type RolesDashboardFixture = Readonly<{
  activeRoleId: string;
  activeRoleTitle: string;
  archivedRoleId: string;
  archivedRoleTitle: string;
  companyName: string;
  companySlug: string;
  counts: Readonly<{ active: number; archived: number; draft: number }>;
  draftRoleId: string;
  draftRoleTitle: string;
  health: Readonly<{
    approvedThisWeek: number;
    oldestPendingBusinessDays: number;
    pendingCount: number;
    totalSubmitted: number;
    weeklyTarget: number;
  }>;
  pausedRoleId: string;
  pausedRoleTitle: string;
}>;

type DashboardActor = Readonly<{
  authUserId: string;
  memberId: string;
}>;

type DashboardReadRow = Readonly<{
  active_count: string;
  approved_this_week: string | null;
  archived_count: string;
  draft_count: string;
  oldest_pending_business_days: number | null;
  pending_count: string | null;
  role_id: string | null;
  total_submitted: string | null;
  weekly_target: number | null;
}>;

function fail(cause: unknown): never {
  throw new Error(fixtureFailureMessage, { cause });
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * dayInMilliseconds);
}

async function withOwnerClient<T>(
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function withWebClient<T>(
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString: localWebDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

function roleLifecycleDates(status: RoleStatus): readonly (Date | null)[] {
  return [
    status === "archived" ? daysAgo(1) : null,
    status === "paused" ? daysAgo(1) : null,
  ];
}

async function insertRole(
  owner: Client,
  input: Readonly<{
    companyId: string;
    memberId: string;
    roleId: string;
    status: RoleStatus;
    title: string;
  }>,
): Promise<void> {
  const [archivedAt, pausedAt] = roleLifecycleDates(input.status);
  await owner.query(
    `insert into app.roles (
       id, company_id, title, status, assigned_member_id,
       weekly_approval_target, time_zone, created_by_member_id,
       archived_at, paused_at
     )
     values (
       $1::uuid, $2::uuid, $3::text, $4::app.role_status, $5::uuid,
       5, $6::text, $5::uuid, $7::timestamptz, $8::timestamptz
     )`,
    [
      input.roleId,
      input.companyId,
      input.title,
      input.status,
      input.memberId,
      input.status === "draft" ? null : "America/Toronto",
      archivedAt,
      pausedAt,
    ],
  );
}

export async function createStoredRoleFixture(
  memberId: string,
): Promise<StoredRoleFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const roleId = randomUUID();
  const companyName = `Stored Role ${suffix}`;
  const companySlug = `stored-role-${suffix}`;
  const roleTitle = `Test Role ${suffix}`;

  try {
    await withOwnerClient("provena_e2e_role_identity_create", async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        await owner.query(
          `insert into app.companies (
             id, name, slug, time_zone, created_by_member_id
           )
           values ($1::uuid, $2::text, $3::extensions.citext, $4::text, $5::uuid)`,
          [companyId, companyName, companySlug, "America/Toronto", memberId],
        );
        await insertRole(owner, {
          companyId,
          memberId,
          roleId,
          status: "active",
          title: roleTitle,
        });
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    });
  } catch (error) {
    fail(error);
  }

  return Object.freeze({ companyName, companySlug, roleId, roleTitle });
}

type CandidateDefinition = Readonly<{
  finalState: "client_approved" | "client_passed" | "submitted";
  transitions: readonly Readonly<{
    fromState: string | null;
    occurredAt: Date;
    reason: string | null;
    toState: string;
  }>[];
}>;

async function insertCandidateHistory(
  owner: Client,
  input: Readonly<{
    companyId: string;
    definition: CandidateDefinition;
    roleId: string;
  }>,
): Promise<void> {
  const personId = randomUUID();
  const candidacyId = randomUUID();
  const events = input.definition.transitions.map((transition) =>
    Object.freeze({ eventId: randomUUID(), ...transition }),
  );
  const first = events[0];
  const last = events.at(-1);
  if (first === undefined || last === undefined) fail("missing event history");

  await owner.query(
    `insert into app.people (id, full_name)
     values ($1::uuid, 'Synthetic dashboard candidate')`,
    [personId],
  );
  await owner.query(
    `insert into app.candidacies (
       id, role_id, person_id, current_pipeline_state,
       current_state_event_id, surfaced_at
     )
     values ($1::uuid, $2::uuid, $3::uuid, $4::app.candidate_pipeline_state,
       $5::uuid, $6::timestamptz)`,
    [
      candidacyId,
      input.roleId,
      personId,
      input.definition.finalState,
      last.eventId,
      first.occurredAt,
    ],
  );

  for (const [index, event] of events.entries()) {
    await owner.query(
      `insert into app.candidate_state_events (
         id, candidacy_id, sequence_number, role_id, company_id,
         from_state, to_state, actor_kind, source_type, reason, occurred_at
       )
       values (
         $1::uuid, $2::uuid, $3::bigint, $4::uuid, $5::uuid,
         $6::app.candidate_pipeline_state, $7::app.candidate_pipeline_state,
         'system', 'roles-dashboard-e2e', $8::text, $9::timestamptz
       )`,
      [
        event.eventId,
        candidacyId,
        index + 1,
        input.roleId,
        input.companyId,
        event.fromState,
        event.toState,
        event.reason,
        event.occurredAt,
      ],
    );
  }
}

function standardHistory(
  finalState: CandidateDefinition["finalState"],
  startDaysAgo: number,
): CandidateDefinition {
  const states = [
    "surfaced",
    "cpl_approved",
    "published",
    "replied",
    "submitted",
  ];
  if (finalState !== "submitted") states.push(finalState);
  return Object.freeze({
    finalState,
    transitions: Object.freeze(
      states.map((toState, index) =>
        Object.freeze({
          fromState: index === 0 ? null : states[index - 1]!,
          occurredAt:
            finalState === "client_approved" && index === states.length - 1
              ? new Date()
              : daysAgo(startDaysAgo - index),
          reason: toState === "client_passed" ? "Synthetic pass" : null,
          toState,
        }),
      ),
    ),
  });
}

export async function createRolesDashboardFixture(
  actor: DashboardActor,
): Promise<RolesDashboardFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const companyName = `Dashboard ${suffix}`;
  const companySlug = `dashboard-${suffix}`;
  const activeRoleId = randomUUID();
  const pausedRoleId = randomUUID();
  const draftRoleId = randomUUID();
  const archivedRoleId = randomUUID();
  const activeRoleTitle = `Active AE ${suffix}`;
  const pausedRoleTitle = `Paused SDR ${suffix}`;
  const draftRoleTitle = `Draft Engineer ${suffix}`;
  const archivedRoleTitle = `Archived Recruiter ${suffix}`;

  try {
    return await withOwnerClient(
      "provena_e2e_roles_dashboard_create",
      async (owner) => {
        await owner.query("begin");
        try {
          await owner.query("set local role provena_migrator");
          await owner.query("set constraints all deferred");
          await owner.query(
            `insert into app.companies (
               id, name, slug, primary_domain, time_zone, created_by_member_id
             )
             values (
               $1::uuid, $2::text, $3::extensions.citext,
               $4::extensions.citext, 'America/Toronto', $5::uuid
             )`,
            [
              companyId,
              companyName,
              companySlug,
              `${companySlug}.example`,
              actor.memberId,
            ],
          );

          for (const role of [
            {
              roleId: activeRoleId,
              status: "active" as const,
              title: activeRoleTitle,
            },
            {
              roleId: pausedRoleId,
              status: "paused" as const,
              title: pausedRoleTitle,
            },
            {
              roleId: draftRoleId,
              status: "draft" as const,
              title: draftRoleTitle,
            },
            {
              roleId: archivedRoleId,
              status: "archived" as const,
              title: archivedRoleTitle,
            },
          ]) {
            await insertRole(owner, {
              companyId,
              memberId: actor.memberId,
              ...role,
            });
          }

          await owner.query(
            `insert into app.role_target_events (
               id, role_id, sequence_number, old_target, new_target,
               effective_at, actor_member_id
             )
             values ($1::uuid, $2::uuid, 1, null, 3, $3::timestamptz, $4::uuid)`,
            [randomUUID(), activeRoleId, daysAgo(60), actor.memberId],
          );

          await insertCandidateHistory(owner, {
            companyId,
            definition: standardHistory("client_approved", 8),
            roleId: activeRoleId,
          });
          await insertCandidateHistory(owner, {
            companyId,
            definition: standardHistory("submitted", 10),
            roleId: activeRoleId,
          });
          await insertCandidateHistory(owner, {
            companyId,
            definition: standardHistory("client_passed", 12),
            roleId: activeRoleId,
          });
          await owner.query("commit");
        } catch (error) {
          await owner.query("rollback").catch(() => undefined);
          fail(error);
        }

        const read = await withWebClient(
          "provena_e2e_roles_dashboard_verify",
          (web) =>
            web.query<DashboardReadRow>(
              `select
               loaded.active_count,
               loaded.draft_count,
               loaded.archived_count,
               loaded.role_id,
               loaded.weekly_target,
               loaded.approved_this_week,
               loaded.total_submitted,
               loaded.pending_count,
               loaded.oldest_pending_business_days
             from private.load_roles_dashboard(
               $1::uuid, $2::uuid, 'active', pg_catalog.transaction_timestamp()
            ) as loaded`,
              [actor.memberId, actor.authUserId],
            ),
        );
        const active = read.rows.find((row) => row.role_id === activeRoleId);
        const first = read.rows[0];
        if (
          active === undefined ||
          first === undefined ||
          active.weekly_target === null ||
          active.approved_this_week === null ||
          active.total_submitted === null ||
          active.pending_count === null ||
          active.oldest_pending_business_days === null
        ) {
          fail("dashboard read did not return the fixture");
        }

        return Object.freeze({
          activeRoleId,
          activeRoleTitle,
          archivedRoleId,
          archivedRoleTitle,
          companyName,
          companySlug,
          counts: Object.freeze({
            active: Number(first.active_count),
            archived: Number(first.archived_count),
            draft: Number(first.draft_count),
          }),
          draftRoleId,
          draftRoleTitle,
          health: Object.freeze({
            approvedThisWeek: Number(active.approved_this_week),
            oldestPendingBusinessDays: active.oldest_pending_business_days,
            pendingCount: Number(active.pending_count),
            totalSubmitted: Number(active.total_submitted),
            weeklyTarget: active.weekly_target,
          }),
          pausedRoleId,
          pausedRoleTitle,
        });
      },
    );
  } catch (error) {
    fail(error);
  }
}
