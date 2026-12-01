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
 * PRO-788 adds the races of sending a planned search:
 * - two dispatches of one search: the second waits for the cycle row, then answers already_dispatched with
 *   no token, and one search is dispatched with one claim token;
 * - a lapsed lease, in both orders: a claim that commits first settles the dispatched search ambiguous and
 *   charges its reserve, so the persist that waited for it answers already_settled and stores nothing; a
 *   persist that commits first leaves the claim, which waited for it, nothing to interrupt;
 * - a persist against the redaction job: the persist waits for the profile the job holds, then counts the
 *   redacted profile and stores no result.
 * Every block is proven with pg_blocking_pids. The only wait that is not a proof is the one that lets a
 * lease lapse between two transactions.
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

// ---------------------------------------------------------------------------
// PRO-788: sending a planned search
// ---------------------------------------------------------------------------

type Search = Readonly<{ id: string; queryText: string; target: string }>;

/**
 * A world whose plan is saved through the save door and whose cycle is searching, so the doors that
 * send a search can be called, with the searches in plan order.
 */
async function searchingWorld(owner: Client) {
  const world = await createWorld(owner);
  const saved = await holdAs<SaveAnswer>(
    owner,
    "provena_worker",
    saveSql,
    saveValues(world, planFor(world)),
  );
  assert.equal(saved.rows[0]?.outcome, "planned");
  await owner.query("commit");
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    "update app.autonomous_sourcing_cycles set status='searching' where id=$1::uuid",
    [world.cycleId],
  );
  await owner.query("commit");
  const rows = await owner.query<{
    id: string;
    queryText: string;
    target: string;
  }>(
    `select id, query_text as "queryText", target_company_id as target
     from app.autonomous_sourcing_persona_searches where cycle_id=$1::uuid order by plan_ordinal`,
    [world.cycleId],
  );
  const searches: readonly Search[] = rows.rows;
  assert.equal(searches.length, world.targets.length);
  return { searches, world };
}

const markSql = `select outcome, claim_token as "claimToken", num_results as "numResults"
  from private.mark_autonomous_sourcing_persona_search_dispatched($1::uuid, $2)`;
const claimSql = `select outcome, search_json ->> 'searchId' as "searchId"
  from private.claim_autonomous_sourcing_persona_search($1::uuid)`;
const persistSql = `select outcome, persisted_count as "persisted", redacted_profile_count as "redacted"
  from private.persist_autonomous_sourcing_persona_results($1::uuid, $2::uuid, $3::uuid, $4::jsonb, null,
    false, $5::int,
    '{"quarantined":0,"employer":0,"excludedEmployer":0,"title":0,"location":0,"experience":0,"tenure":0,"pastEmployer":0,"education":0}'::jsonb)`;

type MarkAnswer = Readonly<{
  claimToken: string | null;
  numResults: number | null;
  outcome: string;
}>;
type PersistAnswer = Readonly<{
  outcome: string;
  persisted: number | null;
  redacted: number | null;
}>;

/** A profile whose current employer is the target company's provider company, matched to it. */
function personRows(person: string, target: string): string {
  return JSON.stringify([
    {
      contentChecksum: "a".repeat(64),
      currentCompanyName: "Synthetic target",
      currentTitle: "Payments Engineer",
      firstName: null,
      fullName: "Synthetic Racer",
      headline: null,
      lastName: null,
      linkedinUrl: `https://www.linkedin.com/in/${person}`,
      matchedTargetCompanyId: target,
      photoUrl: null,
      profileJson: {
        currentEmployment: [
          {
            employerName: "Synthetic target",
            endDate: null,
            providerCompanyId: `provider-${target}`,
            startDate: { precision: "month", value: "2022-01" },
            title: "Payments Engineer",
          },
        ],
        fullName: "Synthetic Racer",
        pastEmployment: [],
        schemaVersion: 5,
        schools: [],
      },
      providerPersonId: person,
      providerRank: 1,
    },
  ]);
}

async function exaConnection(owner: Client): Promise<string> {
  const answer = await holdAs<{ id: string }>(
    owner,
    "provena_worker",
    "select private.ensure_global_provider_connection_id('exa') as id",
    [],
  );
  await owner.query("commit");
  const id = answer.rows[0]?.id;
  assert.ok(id);
  return id;
}

/** Dispatches a search through the door, committed, and answers its claim token. */
async function dispatch(owner: Client, search: Search): Promise<string> {
  const answer = await holdAs<MarkAnswer>(owner, "provena_worker", markSql, [
    search.id,
    search.queryText,
  ]);
  await owner.query("commit");
  assert.equal(answer.rows[0]?.outcome, "dispatched");
  const token = answer.rows[0]?.claimToken;
  assert.ok(token);
  return token;
}

async function searchState(owner: Client, search: Search) {
  const result = await owner.query<{
    claimed: boolean;
    cost: string;
    reason: string | null;
    status: string;
  }>(
    `select status, failure_reason as reason, cost_micro_usd::text as cost, claim_token is not null as claimed
     from app.autonomous_sourcing_persona_searches where id=$1::uuid`,
    [search.id],
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

async function cycleState(owner: Client, world: World) {
  const result = await owner.query<{
    cost: string;
    profiles: string;
    searches: string;
  }>(
    `select cost_micro_usd::text as cost, searches_count::text as searches, profiles_found::text as profiles
     from app.autonomous_sourcing_cycles where id=$1::uuid`,
    [world.cycleId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0];
}

async function resultCount(owner: Client, world: World): Promise<string> {
  const result = await owner.query<{ results: string }>(
    "select count(*)::text as results from app.autonomous_sourcing_results where role_id=$1::uuid",
    [world.roleId],
  );
  assert.ok(result.rows[0]);
  return result.rows[0].results;
}

async function reserveOf(owner: Client, search: Search): Promise<string> {
  const result = await owner.query<{ reserve: string }>(
    "select reserve_micro_usd::text as reserve from app.autonomous_sourcing_persona_searches where id=$1::uuid",
    [search.id],
  );
  assert.ok(result.rows[0]);
  return result.rows[0].reserve;
}

/** Two dispatches of one search: one wins and holds the only claim token. */
async function twoDispatches(owner: Client, first: Client, second: Client) {
  const { searches, world } = await searchingWorld(owner);
  const search = searches[0]!;
  const winner = await holdAs<MarkAnswer>(first, "provena_worker", markSql, [
    search.id,
    search.queryText,
  ]);
  assert.equal(winner.rows[0]?.outcome, "dispatched");
  const token = winner.rows[0]?.claimToken;
  assert.ok(token);
  const contender = await startBlocked<MarkAnswer>(
    owner,
    second,
    "provena_worker",
    markSql,
    [search.id, search.queryText],
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const loser = await contender.pending;
  await second.query("commit");
  assert.equal(loser.rows[0]?.outcome, "already_dispatched");
  assert.equal(loser.rows[0]?.claimToken, null);
  const stored = await owner.query<{ dispatched: string; token: string }>(
    `select count(*) filter (where status='dispatched')::text as dispatched,
       max(claim_token::text) as token
     from app.autonomous_sourcing_persona_searches where cycle_id=$1::uuid and id=$2::uuid`,
    [world.cycleId, search.id],
  );
  assert.equal(stored.rows[0]?.dispatched, "1");
  assert.equal(stored.rows[0]?.token, token);
  const others = await owner.query<{ planned: string }>(
    `select count(*) filter (where status='planned')::text as planned
     from app.autonomous_sourcing_persona_searches where cycle_id=$1::uuid`,
    [world.cycleId],
  );
  assert.equal(others.rows[0]?.planned, String(searches.length - 1));
}

/**
 * A claim of the cycle after a dispatched search's lease lapsed settles it ambiguous and charges its
 * reserve; the persist that waited behind the claim finds the search settled and stores nothing.
 */
async function lapsedLeaseClaimFirst(
  owner: Client,
  first: Client,
  second: Client,
  connectionId: string,
) {
  const { searches, world } = await searchingWorld(owner);
  const search = searches[0]!;
  const token = await dispatch(owner, search);
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    "update app.autonomous_sourcing_persona_searches set lease_expires_at=pg_catalog.now() - interval '1 minute' where id=$1::uuid",
    [search.id],
  );
  await owner.query("commit");
  const claim = await holdAs<{ outcome: string; searchId: string | null }>(
    first,
    "provena_worker",
    claimSql,
    [world.cycleId],
  );
  assert.equal(claim.rows[0]?.outcome, "claimed");
  assert.equal(claim.rows[0]?.searchId, searches[1]!.id);
  const contender = await startBlocked<PersistAnswer>(
    owner,
    second,
    "provena_worker",
    persistSql,
    [search.id, token, connectionId, "[]", 0],
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const late = await contender.pending;
  await second.query("commit");
  assert.equal(late.rows[0]?.outcome, "already_settled");
  const state = await searchState(owner, search);
  assert.deepEqual(
    [state.status, state.reason, state.claimed, state.cost],
    ["ambiguous", "search_interrupted", false, await reserveOf(owner, search)],
  );
  const cycle = await cycleState(owner, world);
  assert.deepEqual(
    [cycle.cost, cycle.searches, cycle.profiles],
    [await reserveOf(owner, search), "1", "0"],
  );
  assert.equal(await resultCount(owner, world), "0");
}

/**
 * A persist that commits before a claim, which waited behind it, runs leaves the claim nothing to
 * interrupt even though the lease has lapsed by the time the claim runs. The short wait only lets the
 * lease lapse between the two transactions; the proof of the lock is the blocked claim.
 */
async function lapsedLeasePersistFirst(
  owner: Client,
  first: Client,
  second: Client,
  connectionId: string,
) {
  const { searches, world } = await searchingWorld(owner);
  const search = searches[0]!;
  const token = await dispatch(owner, search);
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    "update app.autonomous_sourcing_persona_searches set lease_expires_at=pg_catalog.now() + interval '2 seconds' where id=$1::uuid",
    [search.id],
  );
  await owner.query("commit");
  const stored = await holdAs<PersistAnswer>(
    first,
    "provena_worker",
    persistSql,
    [
      search.id,
      token,
      connectionId,
      personRows(`exa-race-${randomUUID()}`, search.target),
      1,
    ],
  );
  assert.equal(stored.rows[0]?.outcome, "persisted");
  await new Promise((resolve) => setTimeout(resolve, 2_500));
  const contender = await startBlocked<{
    outcome: string;
    searchId: string | null;
  }>(owner, second, "provena_worker", claimSql, [world.cycleId]).catch(
    async (error: unknown) => {
      await first.query("rollback");
      throw error;
    },
  );
  await first.query("commit");
  const next = await contender.pending;
  await second.query("commit");
  assert.equal(next.rows[0]?.outcome, "claimed");
  assert.equal(next.rows[0]?.searchId, searches[1]!.id);
  const state = await searchState(owner, search);
  assert.deepEqual(
    [state.status, state.reason, state.claimed],
    ["persisted", null, false],
  );
  const cycle = await cycleState(owner, world);
  assert.deepEqual(
    [cycle.cost, cycle.searches, cycle.profiles],
    [await reserveOf(owner, search), "1", "1"],
  );
  assert.equal(await resultCount(owner, world), "1");
}

/** The redaction job holds a profile while a persist stores a result against it. */
async function persistAgainstRedaction(
  owner: Client,
  first: Client,
  second: Client,
  connectionId: string,
) {
  const person = `exa-race-${randomUUID()}`;
  const earlier = await searchingWorld(owner);
  const earlierSearch = earlier.searches[0]!;
  const earlierToken = await dispatch(owner, earlierSearch);
  const stored = await holdAs<PersistAnswer>(
    owner,
    "provena_worker",
    persistSql,
    [
      earlierSearch.id,
      earlierToken,
      connectionId,
      personRows(person, earlierSearch.target),
      1,
    ],
  );
  await owner.query("commit");
  assert.deepEqual(
    [stored.rows[0]?.outcome, stored.rows[0]?.persisted],
    ["persisted", 1],
  );

  const later = await searchingWorld(owner);
  const laterSearch = later.searches[0]!;
  const laterToken = await dispatch(owner, laterSearch);
  const snapshot = await owner.query<{ id: string }>(
    "select id from app.person_profile_snapshots where external_profile_id=$1",
    [person],
  );
  const snapshotId = snapshot.rows[0]?.id;
  assert.ok(snapshotId);
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);

  // The redaction job's own claim: the profile locked for update, then blanked.
  await first.query("begin");
  await first.query("set local role provena_migrator");
  await first.query(
    "select id from app.person_profile_snapshots where id=$1::uuid for update",
    [snapshotId],
  );
  await first.query(
    "update app.person_profile_snapshots set profile_json='{\"redacted\":true}'::jsonb, profile_redacted_at=pg_catalog.now() where id=$1::uuid",
    [snapshotId],
  );
  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<PersistAnswer>(persistSql, [
    laterSearch.id,
    laterToken,
    connectionId,
    personRows(person, laterSearch.target),
    1,
  ]);
  waiting.catch(() => undefined);
  try {
    await blocked(owner, pid.rows[0].pid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const result = await waiting;
  await second.query("commit");
  assert.deepEqual(
    [
      result.rows[0]?.outcome,
      result.rows[0]?.persisted,
      result.rows[0]?.redacted,
    ],
    ["persisted", 0, 1],
  );
  assert.equal(await resultCount(owner, later.world), "0");
  const state = await searchState(owner, laterSearch);
  assert.deepEqual([state.status, state.claimed], ["persisted", false]);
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
    const connectionId = await exaConnection(owner);
    await twoDispatches(owner, first, second);
    await lapsedLeaseClaimFirst(owner, first, second, connectionId);
    await lapsedLeasePersistFirst(owner, first, second, connectionId);
    await persistAgainstRedaction(owner, first, second, connectionId);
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
