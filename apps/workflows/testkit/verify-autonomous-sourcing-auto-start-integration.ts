import { randomUUID } from "node:crypto";

import {
  loadAutonomousSourcingStartState,
  startAutonomousSourcingRolePersonas,
} from "@provena/application";
import {
  autonomousSourcingPersonaCycleRequestedEventName,
  autonomousSourcingTargetListBuildRequestedEventName,
} from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import {
  FakeAutonomousTargetCompanyAgent,
  FakeExaCompanySearch,
  RecordingEventPublisher,
} from "@provena/testkit";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../../../scripts/local/workflow-runtime-diagnostics.js";
import { createBuildAutonomousSourcingTargetList } from "../src/inngest/build-autonomous-sourcing-target-list.js";
import { createEnrolAutonomousSourcingRoles } from "../src/inngest/enrol-autonomous-sourcing-roles.js";
import { createOutboxDispatcher } from "../src/inngest/outbox-dispatcher.js";

const failureMessage =
  "The local autonomous sourcing automatic start integration check failed.";

interface StartFixture {
  readonly authUserId: string;
  readonly companyBrainId: string;
  readonly companyBrainVersionId: string;
  readonly companyId: string;
  readonly memberId: string;
  /** The Role created after the go-live date, and the one created before it. */
  readonly newRole: RoleFixture;
  readonly oldRole: RoleFixture;
}

interface RoleFixture {
  readonly brainId: string;
  readonly brainVersionId: string;
  readonly roleId: string;
}

function fail(): never {
  throw new Error(failureMessage);
}

function roleFixture(): RoleFixture {
  return Object.freeze({
    brainId: randomUUID(),
    brainVersionId: randomUUID(),
    roleId: randomUUID(),
  });
}

function fixture(): StartFixture {
  return Object.freeze({
    authUserId: randomUUID(),
    companyBrainId: randomUUID(),
    companyBrainVersionId: randomUUID(),
    companyId: randomUUID(),
    memberId: randomUUID(),
    newRole: roleFixture(),
    oldRole: roleFixture(),
  });
}

function quoted(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

const cronEvent = {
  data: { cron: "*/5 * * * *" },
  name: "inngest/scheduled.timer",
} as const;

/**
 * The go-live date is tomorrow, UTC, and the new Role is created after its midnight: a Role any other
 * check or seed created today is before the date, so the sweep cannot start a Role that is not this
 * check's.
 */
async function goLiveDay(owner: Client): Promise<string> {
  const day = await owner.query<{ readonly day: string }>(
    "select ((pg_catalog.now() at time zone 'UTC')::date + 1)::text as day",
  );
  return day.rows[0]?.day ?? fail();
}

async function insertRole(
  owner: Client,
  input: StartFixture,
  role: RoleFixture,
  title: string,
  createdAt: string,
): Promise<void> {
  await owner.query(
    `insert into app.roles (id, company_id, title, status, time_zone, activated_at, created_at,
       created_by_member_id)
     values ($1::uuid, $2::uuid, $3::text, 'active', 'UTC', $4::timestamptz, $4::timestamptz, $5::uuid)`,
    [role.roleId, input.companyId, title, createdAt, input.memberId],
  );
  await owner.query(
    "insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)",
    [role.brainId, role.roleId],
  );
  await owner.query(
    `insert into app.role_brain_versions (id, role_brain_id, version_number, source, schema_version,
       content_checksum, section_coverage_json, created_by_member_id, seniority_band_json)
     values ($1::uuid, $2::uuid, 1, 'human_edit', 1, $3::text, '{}'::jsonb, $4::uuid,
       '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}'::jsonb)`,
    [
      role.brainVersionId,
      role.brainId,
      `auto-start-${role.roleId}`,
      input.memberId,
    ],
  );
  await owner.query(
    `insert into app.role_brain_items (role_brain_version_id, stable_key, section, display_text, ordinal,
       origin_kind, created_by_member_id)
     values ($1::uuid, 'target-1', 'target_company', 'Synthetic Source Company', 0, 'human_authored', $2::uuid)`,
    [role.brainVersionId, input.memberId],
  );
  await owner.query(
    `update app.role_brains set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
     where id = $2::uuid`,
    [role.brainVersionId, role.brainId],
  );
}

async function insertFixture(
  owner: Client,
  input: StartFixture,
  goLive: string,
): Promise<void> {
  const suffix = input.companyId.replaceAll("-", "");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (id, auth_user_id, email, display_name, status)
       values ($1::uuid, $2::uuid, $3::text, 'Synthetic Auto Start Operator', 'active')`,
      [input.memberId, input.authUserId, `auto-start-${suffix}@example.test`],
    );
    await owner.query(
      `insert into app.companies (id, name, slug, status, time_zone, created_by_member_id)
       values ($1::uuid, 'Synthetic Auto Start Company', $2::text, 'active', 'UTC', $3::uuid)`,
      [input.companyId, `auto-start-${suffix}`, input.memberId],
    );
    await owner.query(
      `insert into app.client_company_stages (company_id, headcount, source)
       values ($1::uuid, 50, 'provider')`,
      [input.companyId],
    );
    await owner.query(
      "insert into app.company_brains (id, company_id) values ($1::uuid, $2::uuid)",
      [input.companyBrainId, input.companyId],
    );
    await owner.query(
      `insert into app.company_brain_versions (id, company_brain_id, version_number, source,
         schema_version, content_checksum, section_coverage_json, created_by_member_id)
       values ($1::uuid, $2::uuid, 1, 'human_edit', 1, $3::text, '{}'::jsonb, $4::uuid)`,
      [
        input.companyBrainVersionId,
        input.companyBrainId,
        `auto-start-${suffix}`,
        input.memberId,
      ],
    );
    await owner.query(
      "update app.company_brains set current_version_id = $1::uuid where id = $2::uuid",
      [input.companyBrainVersionId, input.companyBrainId],
    );
    await insertRole(
      owner,
      input,
      input.newRole,
      "Synthetic Auto Start New Role",
      `${goLive} 12:00:00+00`,
    );
    await insertRole(
      owner,
      input,
      input.oldRole,
      "Synthetic Auto Start Old Role",
      `${goLive} 00:00:00+00`,
    );
    // The old Role is the one the go-live midnight just excludes: one second before it.
    await owner.query(
      `update app.roles set created_at = created_at - interval '1 second'
       where id = $1::uuid`,
      [input.oldRole.roleId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * The policy's go-live date as a new policy version, through the operator door. It answers the version
 * the policy was at, which the cleanup returns to.
 */
async function setGoLive(
  owner: Client,
  memberId: string,
  day: string,
): Promise<number> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const current = await owner.query<{ readonly version_number: number }>(
      "select version_number from private.current_autonomous_sourcing_policy()",
    );
    const baseVersion = current.rows[0]?.version_number ?? fail();
    const changed = await owner.query<{ readonly outcome: string }>(
      `select outcome from private.set_autonomous_sourcing_policy(
         $1::uuid, $2::integer, $3::jsonb, 'Automatic start integration check.')`,
      [
        memberId,
        baseVersion,
        JSON.stringify({ autostart_roles_created_from: day }),
      ],
    );
    if (changed.rows[0]?.outcome !== "changed") fail();
    await owner.query("commit");
    return baseVersion;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function rolesSummary(
  owner: Client,
  roleId: string,
): Promise<{
  readonly builds: number;
  readonly cycles: number;
  readonly settings: number;
  readonly starts: number;
}> {
  const found = await owner.query<{
    readonly builds: number;
    readonly cycles: number;
    readonly settings: number;
    readonly starts: number;
  }>(
    `select
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_settings where role_id = $1::uuid) as settings,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_target_list_builds where role_id = $1::uuid) as builds,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_role_starts where role_id = $1::uuid) as starts,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_cycles where role_id = $1::uuid) as cycles`,
    [roleId],
  );
  return found.rows[0] ?? fail();
}

async function exercise(
  owner: Client,
  web: Database,
  worker: Database,
  input: StartFixture,
  goLive: string,
  onGoLiveSet: (baseVersion: number) => void,
): Promise<void> {
  const sweep = (enabled: boolean) =>
    new InngestTestEngine({
      function: createEnrolAutonomousSourcingRoles(
        new Inngest({ id: "local-auto-start-sweep", isDev: true }),
        worker,
        enabled,
      ),
    }).execute({ events: [cronEvent] });

  // The go-live date is unset: the sweep starts nothing, though the new Role is ready.
  const unset = await sweep(true);
  if (
    unset.error !== undefined ||
    (unset.result as { started?: number }).started !== 0
  ) {
    fail();
  }
  if ((await rolesSummary(owner, input.newRole.roleId)).settings !== 0) fail();

  onGoLiveSet(await setGoLive(owner, input.memberId, goLive));
  // The gate off: the function returns before any step.
  const closed = await sweep(false);
  if (
    closed.error !== undefined ||
    JSON.stringify(closed.result) !== JSON.stringify({ enabled: false }) ||
    (await rolesSummary(owner, input.newRole.roleId)).settings !== 0
  ) {
    fail();
  }

  // The gate on: the Role created after the date is started, with no Member action; the older one is not.
  const first = await sweep(true);
  const firstResult = first.result as Record<string, unknown>;
  if (
    first.error !== undefined ||
    firstResult.enabled !== true ||
    firstResult.started !== 1 ||
    firstResult.first_round_starts !== 0
  ) {
    fail();
  }
  const started = await owner.query<{
    readonly audits: number;
    readonly build_open_flag: boolean;
    readonly build_status: string;
    readonly build_trigger: string;
    readonly exclusions: number;
    readonly mode: string;
    readonly settings_enabled: boolean;
    readonly settings_member: string;
    readonly start_kind: string;
    readonly start_requester: string | null;
    readonly start_status: string;
  }>(
    `select setting_row.persona_mode as mode, setting_row.enabled as settings_enabled,
       setting_row.enabled_changed_by_member_id::text as settings_member,
       build_row.trigger_kind as build_trigger, build_row.open_cycle_on_finish as build_open_flag,
       build_row.status as build_status, start_row.start_kind, start_row.status as start_status,
       start_row.requested_by_member_id::text as start_requester,
       (select pg_catalog.count(*)::integer from app.autonomous_sourcing_exclusions as exclusion_row
         where exclusion_row.role_id = setting_row.role_id and exclusion_row.kind = 'client_self') as exclusions,
       (select pg_catalog.count(*)::integer from app.audit_events as audit_row
         where audit_row.action = 'autonomous_sourcing.started' and audit_row.actor_kind = 'system'
           and audit_row.member_id is null and audit_row.after_json ->> 'roleId' = setting_row.role_id::text) as audits
     from app.autonomous_sourcing_settings as setting_row
     join app.autonomous_sourcing_target_list_builds as build_row on build_row.role_id = setting_row.role_id
     join app.autonomous_sourcing_role_starts as start_row on start_row.role_id = setting_row.role_id
     where setting_row.role_id = $1::uuid`,
    [input.newRole.roleId],
  );
  const row = started.rows[0];
  if (
    started.rows.length !== 1 ||
    row?.mode !== "role_personas" ||
    !row.settings_enabled ||
    row.settings_member !== input.memberId ||
    row.build_trigger !== "switch_on" ||
    row.build_open_flag ||
    row.build_status !== "queued" ||
    row.start_kind !== "automatic" ||
    row.start_status !== "pending" ||
    row.start_requester !== null ||
    row.exclusions !== 1 ||
    row.audits !== 1
  ) {
    fail();
  }
  const old = await rolesSummary(owner, input.oldRole.roleId);
  if (old.settings + old.builds + old.starts + old.cycles !== 0) fail();

  // The same pass again starts nothing more and opens nothing while the build works.
  const again = await sweep(true);
  const againResult = again.result as Record<string, unknown>;
  if (
    again.error !== undefined ||
    againResult.started !== 0 ||
    againResult.first_round_starts !== 0
  ) {
    fail();
  }
  const afterAgain = await rolesSummary(owner, input.newRole.roleId);
  if (afterAgain.builds !== 1 || afterAgain.starts !== 1) fail();

  // The build runs with a scripted agent and a lookup that confirms nothing, through the real dispatcher.
  const publisher = new RecordingEventPublisher();
  const dispatch = async () =>
    new InngestTestEngine({
      function: createOutboxDispatcher(
        new Inngest({ id: "local-auto-start-dispatch", isDev: true }),
        worker,
        { claimToken: randomUUID, now: () => new Date(), publisher },
      ),
    }).execute({
      events: [
        { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
      ],
    });
  const buildRow = await owner.query<{ readonly id: string }>(
    "select id::text as id from app.autonomous_sourcing_target_list_builds where role_id = $1::uuid",
    [input.newRole.roleId],
  );
  const buildId = buildRow.rows[0]?.id ?? fail();
  const dispatchedBuild = await dispatch();
  const buildPublication = publisher.published.find(
    (event) =>
      typeof event.envelope === "object" &&
      event.envelope !== null &&
      "recordId" in event.envelope &&
      event.envelope.recordId === buildId,
  );
  if (
    dispatchedBuild.error !== undefined ||
    buildPublication?.eventName !==
      autonomousSourcingTargetListBuildRequestedEventName
  ) {
    fail();
  }
  const built = await new InngestTestEngine({
    function: createBuildAutonomousSourcingTargetList(
      new Inngest({ id: "local-auto-start-build", isDev: true }),
      worker,
      new FakeAutonomousTargetCompanyAgent("success"),
      new FakeExaCompanySearch({ kind: "ok", rows: [] }),
    ),
  }).execute({
    events: [
      {
        data: buildPublication.envelope,
        name: autonomousSourcingTargetListBuildRequestedEventName,
      },
    ],
  });
  if (built.error !== undefined) fail();
  const ended = await owner.query<{
    readonly opened_cycle_id: string | null;
    readonly status: string;
  }>(
    `select status, opened_cycle_id::text as opened_cycle_id
     from app.autonomous_sourcing_target_list_builds where id = $1::uuid`,
    [buildId],
  );
  // The build ended and, queued without the flag, opened no per-company cycle.
  if (
    ended.rows[0]?.status !== "completed" ||
    ended.rows[0].opened_cycle_id !== null ||
    (await rolesSummary(owner, input.newRole.roleId)).cycles !== 0
  ) {
    fail();
  }

  // The next pass opens the Role's first round, with the trigger of an automatic start.
  const second = await sweep(true);
  const secondResult = second.result as Record<string, unknown>;
  if (
    second.error !== undefined ||
    secondResult.first_round_starts !== 1 ||
    secondResult.first_round_opened !== 1 ||
    secondResult.first_round_failed !== 0
  ) {
    fail();
  }
  const round = await owner.query<{
    readonly cycle_id: string;
    readonly cycle_member: string;
    readonly job_key: string;
    readonly job_type: string;
    readonly mode: string;
    readonly start_cycle: string | null;
    readonly start_id: string;
    readonly start_status: string;
    readonly status: string;
    readonly trigger: string;
  }>(
    `select cycle_row.id::text as cycle_id, cycle_row.status, cycle_row.trigger, cycle_row.persona_mode as mode,
       cycle_row.requested_by_member_id::text as cycle_member, job_row.job_type, job_row.idempotency_key as job_key,
       start_row.id::text as start_id, start_row.status as start_status,
       start_row.first_cycle_id::text as start_cycle
     from app.autonomous_sourcing_cycles as cycle_row
     join app.job_runs as job_row on job_row.id = cycle_row.job_run_id
     join app.autonomous_sourcing_role_starts as start_row on start_row.role_id = cycle_row.role_id
     where cycle_row.role_id = $1::uuid`,
    [input.newRole.roleId],
  );
  const opened = round.rows[0];
  if (
    round.rows.length !== 1 ||
    opened?.status !== "queued" ||
    opened.trigger !== "auto_start" ||
    opened.mode !== "role_personas" ||
    opened.job_type !== "run-autonomous-sourcing-persona-cycle-v1" ||
    opened.job_key !== opened.start_id ||
    opened.start_status !== "opened" ||
    opened.start_cycle !== opened.cycle_id ||
    opened.cycle_member !== input.memberId
  ) {
    fail();
  }

  // The real dispatcher publishes the round's own event on identifiers alone.
  const dispatchedRound = await dispatch();
  const roundPublication = publisher.published.find(
    (event) =>
      typeof event.envelope === "object" &&
      event.envelope !== null &&
      "recordId" in event.envelope &&
      event.envelope.recordId === opened.cycle_id,
  );
  if (
    dispatchedRound.error !== undefined ||
    roundPublication?.eventName !==
      autonomousSourcingPersonaCycleRequestedEventName
  ) {
    fail();
  }

  // A repeat pass opens no second round and starts nothing.
  const third = await sweep(true);
  const thirdResult = third.result as Record<string, unknown>;
  if (
    third.error !== undefined ||
    thirdResult.started !== 0 ||
    thirdResult.first_round_starts !== 0 ||
    (await rolesSummary(owner, input.newRole.roleId)).cycles !== 1
  ) {
    fail();
  }

  // The web reads where both Roles stand: the new one is running its first round, the old one waits
  // for the go-live date.
  const actor = {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
  };
  const states = await loadAutonomousSourcingStartState(web, actor, [
    input.newRole.roleId,
    input.oldRole.roleId,
  ]);
  if (states.outcome !== "loaded" || states.states.length !== 2) fail();
  const [newState, oldState] = states.states;
  if (
    newState?.roleId !== input.newRole.roleId ||
    !newState.running ||
    newState.openCycleId !== opened.cycle_id ||
    newState.start?.status !== "opened" ||
    newState.start.kind !== "automatic" ||
    newState.start.firstCycleId !== opened.cycle_id ||
    oldState?.roleId !== input.oldRole.roleId ||
    oldState.running ||
    oldState.personaMode !== null ||
    oldState.start !== null ||
    !oldState.waits.includes("before_go_live")
  ) {
    fail();
  }

  // A Member can start the older Role, with no go-live check, by the same path; a repeat is unchanged.
  const gate = { rolePersonasEnabled: true } as const;
  const memberStart = await startAutonomousSourcingRolePersonas(
    web,
    {
      ...actor,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(0),
      idempotencyKey: randomUUID(),
      roleId: input.oldRole.roleId,
    },
    gate,
  );
  if (
    memberStart.outcome !== "started" ||
    memberStart.startId === null ||
    memberStart.lockVersion !== BigInt(1)
  ) {
    fail();
  }
  const repeat = await startAutonomousSourcingRolePersonas(
    web,
    {
      ...actor,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(1),
      idempotencyKey: randomUUID(),
      roleId: input.oldRole.roleId,
    },
    gate,
  );
  const closedGate = await startAutonomousSourcingRolePersonas(
    web,
    {
      ...actor,
      correlationId: randomUUID(),
      expectedLockVersion: BigInt(1),
      idempotencyKey: randomUUID(),
      roleId: input.oldRole.roleId,
    },
    { rolePersonasEnabled: false },
  );
  if (
    repeat.outcome !== "unchanged" ||
    closedGate.outcome !== "feature_disabled"
  ) {
    fail();
  }
  const memberRow = await owner.query<{
    readonly kind: string;
    readonly requester: string | null;
  }>(
    `select start_kind as kind, requested_by_member_id::text as requester
     from app.autonomous_sourcing_role_starts where role_id = $1::uuid`,
    [input.oldRole.roleId],
  );
  if (
    memberRow.rows.length !== 1 ||
    memberRow.rows[0]?.kind !== "member" ||
    memberRow.rows[0].requester !== input.memberId
  ) {
    fail();
  }
}

/**
 * Removes the fixture's rows and everything the start, the build and the first round wrote for its
 * Roles, the shared Exa connection and gate the build's confirmation created (other checks require
 * them absent) and the policy versions that set the go-live date. Foreign keys and the immutable
 * triggers are off for the delete, so the order does not matter.
 */
async function removeFixture(
  owner: Client,
  input: StartFixture,
  policyBaseVersion: number | null,
): Promise<void> {
  const roleIds = [input.newRole.roleId, input.oldRole.roleId];
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    const tables = await owner.query<{ readonly table_name: string }>(
      `select table_name from information_schema.columns
       where table_schema = 'app' and column_name = 'role_id' and table_name <> 'roles'`,
    );
    const ids = async (query: string): Promise<readonly string[]> =>
      (await owner.query<{ readonly id: string }>(query, [roleIds])).rows.map(
        (found) => found.id,
      );
    const cycleIds = await ids(
      "select id::text as id from app.autonomous_sourcing_cycles where role_id = any($1::uuid[])",
    );
    const buildIds = await ids(
      "select id::text as id from app.autonomous_sourcing_target_list_builds where role_id = any($1::uuid[])",
    );
    const startIds = await ids(
      "select id::text as id from app.autonomous_sourcing_role_starts where role_id = any($1::uuid[])",
    );
    const exclusionIds = await ids(
      "select id::text as id from app.autonomous_sourcing_exclusions where role_id = any($1::uuid[])",
    );
    const aiRunIds = await ids(
      `select ai_run_id::text as id from app.autonomous_sourcing_target_list_builds
       where role_id = any($1::uuid[]) and ai_run_id is not null`,
    );
    const policyIds =
      policyBaseVersion === null
        ? []
        : (
            await owner.query<{ readonly id: string }>(
              `select id::text as id from app.autonomous_sourcing_policy_versions
               where version_number > $1::integer`,
              [policyBaseVersion],
            )
          ).rows.map((found) => found.id);
    const subjectIds = [...cycleIds, ...buildIds];
    const resourceIds = [
      ...subjectIds,
      ...startIds,
      ...exclusionIds,
      ...policyIds,
      ...roleIds,
    ];
    await owner.query(
      "delete from app.job_runs where subject_id = any($1::uuid[])",
      [subjectIds],
    );
    await owner.query(
      "delete from app.outbox_events where aggregate_id = any($1::uuid[])",
      [subjectIds],
    );
    await owner.query(
      `delete from app.audit_events where resource_id = any($1::uuid[])
         or after_json ->> 'roleId' = any($2::text[])`,
      [resourceIds, roleIds],
    );
    await owner.query(
      `delete from app.idempotency_records where scope like 'autonomous_sourcing.start_role_personas:%'
         and resource_id = any($1::uuid[])`,
      [roleIds],
    );
    await owner.query(
      `delete from app.role_brain_items where role_brain_version_id in
         (select id from app.role_brain_versions where role_brain_id in
           (select id from app.role_brains where role_id = any($1::uuid[])))`,
      [roleIds],
    );
    await owner.query(
      `delete from app.role_brain_versions where role_brain_id in
         (select id from app.role_brains where role_id = any($1::uuid[]))`,
      [roleIds],
    );
    for (const { table_name: tableName } of tables.rows) {
      await owner.query(
        `delete from app.${quoted(tableName)} where role_id = any($1::uuid[])`,
        [roleIds],
      );
    }
    await owner.query("delete from app.ai_runs where id = any($1::uuid[])", [
      aiRunIds,
    ]);
    await owner.query(
      `delete from app.provider_connections
       where provider = 'exa' and scope_type = 'global' and scope_key = 'global'`,
    );
    await owner.query("delete from app.exa_rate_gate where singleton");
    await owner.query("delete from app.roles where id = any($1::uuid[])", [
      roleIds,
    ]);
    await owner.query(
      "delete from app.client_company_stages where company_id = $1::uuid",
      [input.companyId],
    );
    await owner.query(
      "delete from app.company_brain_versions where company_brain_id = $1::uuid",
      [input.companyBrainId],
    );
    await owner.query("delete from app.company_brains where id = $1::uuid", [
      input.companyBrainId,
    ]);
    await owner.query("delete from app.companies where id = $1::uuid", [
      input.companyId,
    ]);
    if (policyBaseVersion !== null) {
      // The go-live date was written as policy versions above the version the check found, and
      // nothing else writes a version during it; the check returns the policy to that version.
      await owner.query(
        "delete from app.autonomous_sourcing_policy_changes where version_number > $1::integer",
        [policyBaseVersion],
      );
      await owner.query(
        "delete from app.autonomous_sourcing_policy_versions where version_number > $1::integer",
        [policyBaseVersion],
      );
    }
    await owner.query("delete from app.members where id = $1::uuid", [
      input.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("delete from auth.users where id = $1::uuid", [
      input.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * Starts a Role by itself: with a go-live date in the policy, the cron function starts the Role
 * created after it and not the older one, its target list build ends without opening a per-company
 * cycle, and the next pass opens its first persona round with the automatic trigger, through the real
 * dispatcher and doors with fake providers. A Member then starts the older Role by the same path.
 * Nothing here calls a provider.
 */
export async function verifyAutonomousSourcingAutoStartIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const input = fixture();
  const owner = new Client({
    application_name: "provena_auto_start_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let web: Database | undefined;
  let worker: Database | undefined;
  let connected = false;
  let inserted = false;
  let policyBaseVersion: number | null = null;
  let failed = false;
  let stage: WorkflowRuntimeChildStage = "topology";
  const cleanupFailed = (caught?: unknown): void => {
    reportWorkflowRuntimeChildFailure("cleanup", caught);
    failed = true;
  };
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    stage = "fixture";
    await owner.connect();
    connected = true;
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    const goLive = await goLiveDay(owner);
    inserted = true;
    await insertFixture(owner, input, goLive);
    stage = "exercise";
    await exercise(owner, web, worker, input, goLive, (version) => {
      policyBaseVersion = version;
    });
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (worker !== undefined) await worker.close().catch(cleanupFailed);
    if (web !== undefined) await web.close().catch(cleanupFailed);
    if (connected && inserted) {
      await removeFixture(owner, input, policyBaseVersion).catch(cleanupFailed);
    }
    if (connected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) fail();
}
