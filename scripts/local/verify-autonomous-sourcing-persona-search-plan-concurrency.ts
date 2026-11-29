import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with real sessions, how a cycle's persona search plan is saved when two callers meet:
 * - two saves of one cycle: the second waits for the cycle row the first holds, then answers replayed,
 *   and the rows are the first's plan, once;
 * - a Member's removal of a target company that commits first makes the save refuse the plan with
 *   company_not_plannable and write nothing;
 * - a save that commits first makes the Member's removal wait for the cycle row and then succeed, and
 *   the planned search of the removed company stays for the dispatch to settle.
 * Every block is proven with pg_blocking_pids, never with a sleep.
 */

export function parseAutonomousSourcingPersonaSearchPlanConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

function client(name: string) {
  return new Client({
    application_name: `provena_persona_search_plan_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}

async function blocked(owner: Client, pid: number) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked",
      [pid],
    );
    if (state.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("The contender did not block.");
}

type Role = "provena_migrator" | "provena_web" | "provena_worker";

/** Opens a transaction as a role and runs the statement in it; the caller commits or rolls back. */
async function holdAs<Row extends QueryResultRow = QueryResultRow>(
  connection: Client,
  role: Role,
  sql: string,
  values: readonly unknown[],
) {
  await connection.query("begin");
  await connection.query(`set local role ${role}`);
  return connection.query<Row>(sql, [...values]);
}

/**
 * Starts a statement in an open transaction and answers when it is blocked on a lock. The pending
 * answer travels in an object: returning the promise itself would make this function wait for it.
 */
async function startBlocked<Row extends QueryResultRow = QueryResultRow>(
  owner: Client,
  connection: Client,
  role: Role,
  sql: string,
  values: readonly unknown[],
) {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  await connection.query("begin");
  await connection.query(`set local role ${role}`);
  const waiting = connection.query<Row>(sql, [...values]);
  waiting.catch(() => undefined);
  await blocked(owner, pid.rows[0].pid);
  return { pending: waiting };
}

type Member = Readonly<{ auth: string; id: string }>;
type World = Readonly<{
  cycleId: string;
  member: Member;
  personaId: string;
  roleId: string;
  targets: readonly string[];
  versionId: string;
}>;

async function createMember(owner: Client): Promise<Member> {
  const auth = randomUUID();
  const id = randomUUID();
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
    [id, auth, `persona-search-plan-${id}@example.test`],
  );
  await owner.query("commit");
  return { auth, id };
}

const bandJson =
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}';

/**
 * A Company with a Role in the role_personas mode, a brief, two target companies that can be
 * searched, one persona naming both as source companies, and a cycle in planning, all through the
 * owner: the doors under test take it from there.
 */
async function createWorld(owner: Client): Promise<World> {
  const member = await createMember(owner);
  const company = randomUUID();
  const roleId = randomUUID();
  const companyBrain = randomUUID();
  const companyBrainVersion = randomUUID();
  const roleBrain = randomUUID();
  const roleBrainVersion = randomUUID();
  const briefId = randomUUID();
  const jobRunId = randomUUID();
  const cycleId = randomUUID();
  const personaId = randomUUID();
  const versionId = randomUUID();
  const targets = [randomUUID(), randomUUID()];
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic search plan company',$2,'UTC',$3::uuid)",
      [company, `search-plan-${company}`, member.id],
    );
    await owner.query(
      "insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)",
      [companyBrain, company],
    );
    await owner.query(
      `insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id)
       values($1::uuid,$2::uuid,1,'human_edit',1,'search-plan-lane','{}'::jsonb,$3::uuid)`,
      [companyBrainVersion, companyBrain, member.id],
    );
    await owner.query(
      "update app.company_brains set current_version_id=$1::uuid where id=$2::uuid",
      [companyBrainVersion, companyBrain],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
       values($1::uuid,$2::uuid,'Synthetic search plan role','active','UTC',pg_catalog.now(),$3::uuid)`,
      [roleId, company, member.id],
    );
    await owner.query(
      "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
      [roleBrain, roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
       values($1::uuid,$2::uuid,1,'human_edit',1,'search-plan-lane','{}'::jsonb,$3::uuid,$4::jsonb)`,
      [roleBrainVersion, roleBrain, member.id, bandJson],
    );
    await owner.query(
      "update app.role_brains set current_version_id=$1::uuid, latest_approved_version_id=$1::uuid where id=$2::uuid",
      [roleBrainVersion, roleBrain],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at,persona_mode)
       values($1::uuid,true,$2::uuid,pg_catalog.now(),'per_company')`,
      [roleId, member.id],
    );
    await owner.query(
      "update app.autonomous_sourcing_settings set persona_mode='role_personas' where role_id=$1::uuid",
      [roleId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_briefs(id,role_id,source_kind,role_brain_version_id,
         company_brain_version_id,client_stage_lock_version,schema_version,brief_json,fingerprint)
       values($1::uuid,$2::uuid,'role_brain',$3::uuid,$4::uuid,1,1,$5::jsonb,$6)`,
      [
        briefId,
        roleId,
        roleBrainVersion,
        companyBrainVersion,
        JSON.stringify({
          antiPatterns: [],
          company: {
            growth: [],
            sellsTo: [],
            stage: {
              fundingTotalUsd: null,
              growthBasisPoints: null,
              headcount: 50,
              latestRound: null,
            },
            stageAndFunding: [],
            whatTheyDo: [],
          },
          locationRule: [],
          mustHaves: [
            {
              id: "m1",
              sourceKey: "must_have:1",
              text: "Five years of payments",
            },
          ],
          namedCompanies: [],
          niceToHaves: [],
          role: { companyId: company, id: roleId, title: "Synthetic role" },
          schemaVersion: 1,
          seniority: { band: JSON.parse(bandJson) as unknown, texts: [] },
          targetBackgrounds: [],
        }),
        `${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "")}`,
      ],
    );
    for (const [index, targetId] of targets.entries()) {
      await owner.query(
        `insert into app.autonomous_sourcing_target_companies(id,role_id,name,source_group,status,provider_company_id,excluded)
         values($1::uuid,$2::uuid,$3,'recommended','queued',$4,false)`,
        [
          targetId,
          roleId,
          `Synthetic target ${String(index + 1)}`,
          `provider-${targetId}`,
        ],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_target_company_sources(role_id,target_company_id,source_group,reason,ordinal)
         values($1::uuid,$2::uuid,'recommended','Synthetic reason',$3)`,
        [roleId, targetId, index + 1],
      );
    }
    await owner.query(
      "insert into app.autonomous_sourcing_role_personas(id,role_id) values($1::uuid,$2::uuid)",
      [personaId, roleId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_role_persona_versions(id,role_id,persona_id,version_number,origin,
         schema_version,spec_json,label,rationale,created_by_member_id)
       values($1::uuid,$2::uuid,$3::uuid,1,'human_edit',2,$4::jsonb,'Synthetic persona','Synthetic rationale',$5::uuid)`,
      [
        versionId,
        roleId,
        personaId,
        JSON.stringify({
          currentEmployers: targets,
          educationLevel: "none",
          employment: "current",
          experienceYears: { max: 8, min: 3 },
          locations: ["London"],
          minTenureMonths: 12,
          pastEmployers: [],
          schemaVersion: 2,
          titles: ["Payments Engineer"],
        }),
        member.id,
      ],
    );
    for (const [index, targetId] of targets.entries()) {
      await owner.query(
        `insert into app.autonomous_sourcing_role_persona_companies(persona_version_id,role_id,kind,ordinal,target_company_id)
         values($1::uuid,$2::uuid,'source',$3,$4::uuid)`,
        [versionId, roleId, index, targetId],
      );
    }
    await owner.query(
      "update app.autonomous_sourcing_role_personas set current_version_id=$1::uuid, lock_version=1 where id=$2::uuid",
      [versionId, personaId],
    );
    await owner.query(
      `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
         idempotency_key,input_json,correlation_id)
       values($1::uuid,'fixture-cycle-job','bulk','autonomous_sourcing_cycle',$2::uuid,'pending',1,$3,'{}'::jsonb,$4::uuid)`,
      [jobRunId, cycleId, `search-plan-${cycleId}`, randomUUID()],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_cycles(id,role_id,cycle_number,status,trigger,policy_version_id,
         role_brain_version_id,job_run_id,persona_mode,brief_id)
       values($1::uuid,$2::uuid,1,'planning','manual','a5000000-0000-4000-8000-000000000001',$3::uuid,$4::uuid,
         'role_personas',$5::uuid)`,
      [cycleId, roleId, roleBrainVersion, jobRunId, briefId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return { cycleId, member, personaId, roleId, targets, versionId };
}

function fingerprint(): string {
  return `${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "")}`;
}

/** A plan with one company search for each target company of the persona. */
function planFor(world: World): string {
  return JSON.stringify({
    personas: [
      {
        counts: {
          companiesSkipped: 0,
          companySearchesPlanned: world.targets.length,
          duplicatesSkipped: 0,
          marketSearchesPlanned: 0,
          pairsExhausted: 0,
          queriesRefused: 0,
          variantsSkippedLowYield: 0,
        },
        personaId: world.personaId,
        rank: 0,
        status: "planned",
        versionId: world.versionId,
      },
    ],
    searches: world.targets.map((targetId, ordinal) => ({
      failureReason: null,
      fingerprint: fingerprint(),
      ordinal,
      personaId: world.personaId,
      queryText: `Payments Engineer currently at Synthetic target ${String(ordinal + 1)} in London`,
      scope: "company",
      status: "planned",
      targetCompanyId: targetId,
      variantIndex: 0,
      variantKind: "all_titles",
      versionId: world.versionId,
    })),
    stopReason: null,
  });
}

const saveSql = `select outcome, refusal_code as "refusalCode", planned_count as "plannedCount",
    not_sent_count as "notSentCount"
  from private.plan_autonomous_sourcing_persona_searches($1::uuid, $2::jsonb, $3::uuid)`;
const removeSql = `select outcome, removed
  from private.remove_autonomous_sourcing_target($1::uuid, $2::uuid, $3::uuid, $4::uuid, 0::int8, $5::uuid, $6::uuid)`;

type SaveAnswer = Readonly<{
  outcome: string;
  refusalCode: string | null;
  plannedCount: number | null;
  notSentCount: number | null;
}>;

function saveValues(world: World, plan: string): readonly unknown[] {
  return [world.cycleId, plan, randomUUID()];
}

function removeValues(world: World, target: string): readonly unknown[] {
  return [
    world.member.id,
    world.member.auth,
    world.roleId,
    target,
    randomUUID(),
    randomUUID(),
  ];
}

async function rowCounts(owner: Client, world: World) {
  const result = await owner.query<{
    personas: string;
    planned: string | null;
    searches: string;
  }>(
    `select
       (select count(*) from app.autonomous_sourcing_cycle_role_personas where cycle_id=$1::uuid)::text as personas,
       (select count(*) from app.autonomous_sourcing_persona_searches where cycle_id=$1::uuid)::text as searches,
       (select persona_searches_planned_at::text from app.autonomous_sourcing_cycles where id=$1::uuid) as planned`,
    [world.cycleId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

async function twoSaves(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const plan = planFor(world);
  const winner = await holdAs<SaveAnswer>(
    first,
    "provena_worker",
    saveSql,
    saveValues(world, plan),
  );
  assert.equal(winner.rows[0]?.outcome, "planned");
  assert.equal(winner.rows[0]?.plannedCount, world.targets.length);
  const contender = await startBlocked<SaveAnswer>(
    owner,
    second,
    "provena_worker",
    saveSql,
    saveValues(world, plan),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const replay = await contender.pending;
  await second.query("commit");
  assert.equal(replay.rows[0]?.outcome, "replayed");
  assert.equal(replay.rows[0]?.plannedCount, world.targets.length);
  const counts = await rowCounts(owner, world);
  assert.equal(counts.searches, String(world.targets.length));
  assert.equal(counts.personas, "1");
  assert.ok(counts.planned);
}

async function removalBeforeSave(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const removal = await holdAs<{ outcome: string; removed: boolean }>(
    first,
    "provena_web",
    removeSql,
    removeValues(world, world.targets[0]!),
  );
  assert.equal(removal.rows[0]?.outcome, "removed");
  const contender = await startBlocked<SaveAnswer>(
    owner,
    second,
    "provena_worker",
    saveSql,
    saveValues(world, planFor(world)),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const refused = await contender.pending;
  await second.query("commit");
  assert.equal(refused.rows[0]?.outcome, "refused");
  assert.equal(refused.rows[0]?.refusalCode, "company_not_plannable");
  const counts = await rowCounts(owner, world);
  assert.equal(counts.searches, "0");
  assert.equal(counts.personas, "0");
  assert.equal(counts.planned, null);
}

async function saveBeforeRemoval(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const winner = await holdAs<SaveAnswer>(
    first,
    "provena_worker",
    saveSql,
    saveValues(world, planFor(world)),
  );
  assert.equal(winner.rows[0]?.outcome, "planned");
  const contender = await startBlocked<{ outcome: string }>(
    owner,
    second,
    "provena_web",
    removeSql,
    removeValues(world, world.targets[0]!),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const removed = await contender.pending;
  await second.query("commit");
  assert.equal(removed.rows[0]?.outcome, "removed");
  const counts = await rowCounts(owner, world);
  assert.equal(counts.searches, String(world.targets.length));
  const left = await owner.query<{ status: string }>(
    `select status from app.autonomous_sourcing_persona_searches
     where cycle_id=$1::uuid and target_company_id=$2::uuid`,
    [world.cycleId, world.targets[0]],
  );
  assert.deepEqual(
    left.rows.map((row) => row.status),
    ["planned"],
  );
}

async function main() {
  if (
    !parseAutonomousSourcingPersonaSearchPlanConcurrencyArguments(
      process.argv.slice(2),
    )
  )
    throw new Error("arguments");
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    await owner.query(
      "grant provena_worker to postgres with inherit false, set true",
    );
    await twoSaves(owner, first, second, await createWorld(owner));
    await removalBeforeSave(owner, first, second, await createWorld(owner));
    await saveBeforeRemoval(owner, first, second, await createWorld(owner));
    console.log("Autonomous sourcing persona search plan concurrency passed.");
  } finally {
    for (const connection of [first, second, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main().catch(() => {
    console.error(
      "Autonomous sourcing persona search plan concurrency failed.",
    );
    process.exitCode = 1;
  });
}
