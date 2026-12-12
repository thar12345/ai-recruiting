import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with two real sessions, how the 30 day redaction of an unreviewed
 * autonomous judge rejection meets a Member's approval of the same drawn result,
 * and how it meets the write of the career facts built from the same profile.
 * When the approval holds the result first, the redaction does not wait: it
 * leaves the profile for the next hour and the approval finishes on an intact
 * profile. When the redaction holds the result first, the approval waits for it
 * and then finds a result that is no longer reviewable, so no candidacy is opened
 * on a blanked profile. Career facts follow the same two orders: a write that
 * holds the profile first makes the redaction leave it for the next hour, and a
 * redaction that holds it first makes the write wait and answer snapshot_redacted,
 * so no facts exist for a blanked profile. Every block is proven with
 * pg_blocking_pids, never with a sleep.
 */

export function parseAutonomousRejectRedactionConcurrencyArguments(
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
    application_name: `provena_reject_redaction_${name}`,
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

async function isBlocked(owner: Client, pid: number) {
  const state = await owner.query<{ blocked: boolean }>(
    "select cardinality(pg_blocking_pids($1::integer)) > 0 as blocked",
    [pid],
  );
  return state.rows[0]?.blocked === true;
}

type Role = "provena_migrator" | "provena_web" | "provena_worker";

/** One statement in its own short transaction as the given role. */
async function as<Row extends QueryResultRow = QueryResultRow>(
  connection: Client,
  role: Role,
  sql: string,
  values: readonly unknown[] = [],
) {
  await connection.query("begin");
  try {
    await connection.query(`set local role ${role}`);
    const result = await connection.query<Row>(sql, [...values]);
    await connection.query("commit");
    return result;
  } catch (error) {
    await connection.query("rollback");
    throw error;
  }
}

type World = Readonly<{ auth: string; member: string; company: string }>;

async function createWorld(owner: Client): Promise<World> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
    [member, auth, `redaction-${member}@example.test`],
  );
  await owner.query(
    "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic redaction company',$2,'UTC',$3::uuid)",
    [company, `redaction-${company}`, member],
  );
  await owner.query(
    "insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)",
    [brain, company],
  );
  await owner.query(
    `insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
     values($1::uuid,$2::uuid,1,'human_edit',1,'redaction-fixture','{}'::jsonb,$3::uuid)`,
    [version, brain, member],
  );
  await owner.query(
    "update app.company_brains set current_version_id=$1::uuid where id=$2::uuid",
    [version, brain],
  );
  await owner.query(
    "insert into app.client_company_stages(company_id,headcount,source,observed_at) values($1::uuid,50,'provider',pg_catalog.now())",
    [company],
  );
  await owner.query("commit");
  return { auth, company, member };
}

type Drawn = Readonly<{
  roleId: string;
  resultId: string;
  snapshotId: string;
  personId: string;
}>;

/**
 * A Role with a cycle the way production leaves one after its search stage, and
 * one result the judge turned away 40 days ago, drawn into the reject sample and
 * still undecided.
 */
async function createDrawnResult(
  owner: Client,
  world: World,
  label: string,
): Promise<Drawn> {
  const roleId = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
     values($1::uuid,$2::uuid,$3,'active','UTC',pg_catalog.now(),$4::uuid)`,
    [roleId, world.company, `Redaction race ${label}`, world.member],
  );
  await owner.query(
    "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
    [brain, roleId],
  );
  await owner.query(
    `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
     values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid,'{"levelMin":"mid","levelMax":"senior","yearsMin":3,"yearsMax":10}'::jsonb)`,
    [version, brain, `redaction-${label}`, world.member],
  );
  await owner.query(
    `insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id)
     values($1::uuid,'target-1','target_company','Synthetic One',0,'human_authored',$2::uuid),
           ($1::uuid,'must_have:1','must_have','Runs payment systems',0,'human_authored',$2::uuid)`,
    [version, world.member],
  );
  await owner.query(
    "update app.role_brains set current_version_id=$1::uuid,latest_approved_version_id=$1::uuid where id=$2::uuid",
    [version, brain],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at)
     values($1::uuid,true,$2::uuid,pg_catalog.now())`,
    [roleId, world.member],
  );
  await owner.query("commit");

  const requested = await as<{ outcome: string; cycle_id: string }>(
    owner,
    "provena_web",
    "select outcome, cycle_id from private.request_autonomous_sourcing_cycle($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)",
    [world.member, world.auth, roleId, randomUUID(), randomUUID()],
  );
  assert.equal(requested.rows[0]?.outcome, "requested");
  const cycleId = requested.rows[0]?.cycle_id;
  assert.ok(cycleId);
  const claimed = await as<{ claim_token: string }>(
    owner,
    "provena_worker",
    "select claim_token from private.claim_autonomous_sourcing_cycle($1::uuid)",
    [cycleId],
  );
  await as(
    owner,
    "provena_worker",
    "select outcome from private.release_autonomous_sourcing_cycle($1::uuid,$2::uuid)",
    [cycleId, claimed.rows[0]?.claim_token],
  );

  const personId = randomUUID();
  const snapshotId = randomUUID();
  const resultId = randomUUID();
  const batchId = randomUUID();
  const personaVersion = randomUUID();
  const searchId = randomUUID();
  await owner.query("begin");
  await owner.query("set local role provena_migrator");
  await owner.query(
    `update app.autonomous_sourcing_target_companies
        set status='queued', provider_company_id='exa-'||rank::text||'-'||$2::text,
            domain='company-'||rank::text||'.example.test'
      where role_id=$1::uuid and status='pending_lookup'`,
    [roleId, label],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_company_stages(provider_company_id,lookup_status,headcount,facts_observed_at)
     select target_row.provider_company_id, 'found', 10, pg_catalog.now()
       from app.autonomous_sourcing_target_companies as target_row
      where target_row.role_id=$1::uuid and target_row.provider_company_id is not null
     on conflict do nothing`,
    [roleId],
  );
  const target = await owner.query<{ id: string; provider: string }>(
    "select id, provider_company_id as provider from app.autonomous_sourcing_target_companies where role_id=$1::uuid order by rank limit 1",
    [roleId],
  );
  const targetRow = target.rows[0];
  assert.ok(targetRow);
  await owner.query(
    `insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
     values($1::uuid,$2::uuid,$3::uuid,1,'human_edit',1,
       pg_catalog.jsonb_build_object('schemaVersion',1,
         'company',pg_catalog.jsonb_build_object('targetCompanyId',$3::uuid,'providerCompanyId',$4::text),
         'employment','current','titles',pg_catalog.jsonb_build_array('Staff Engineer'),
         'locations','[]'::jsonb,'experienceYears',pg_catalog.jsonb_build_object('min',0,'max',null),
         'minTenureMonths',0,'education',null,'sourceGroup','mentioned','rationale','Synthetic persona.'),
       'Synthetic persona.',$5::uuid,$6::uuid)`,
    [
      personaVersion,
      roleId,
      targetRow.id,
      targetRow.provider,
      world.member,
      version,
    ],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_searches(id,role_id,cycle_id,target_company_id,persona_version_id)
     values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)`,
    [searchId, roleId, cycleId, targetRow.id, personaVersion],
  );
  await owner.query(
    "insert into app.people(id,full_name) values($1::uuid,$2)",
    [personId, `Synthetic Racer ${label}`],
  );
  await owner.query(
    `insert into app.person_profile_snapshots(id,person_id,profile_schema_version,provider,full_name,profile_json,content_checksum,observed_at)
     values($1::uuid,$2::uuid,5,'exa',$3,
       pg_catalog.jsonb_build_object('schemaVersion',5,'profileText','Led card payment systems.'),
       $4,pg_catalog.now())`,
    [
      snapshotId,
      personId,
      `Synthetic Racer ${label}`,
      `redaction-${snapshotId}`,
    ],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,search_id,target_company_id,status)
     values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,'awaiting_judgement')`,
    [resultId, roleId, personId, snapshotId, cycleId, searchId, targetRow.id],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,status,result_ids,attempt_count,settled_at)
     values($1::uuid,$2::uuid,$3::uuid,0,'persisted',array[$4::uuid],1,pg_catalog.now())`,
    [batchId, roleId, cycleId, resultId],
  );
  await owner.query(
    `insert into app.autonomous_sourcing_judgements(role_id,result_id,cycle_id,batch_id,attempt,status,verdict,model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,role_brain_version_id,profile_snapshot_id,projection_version,seniority_fit,created_at)
     select $1::uuid,$2::uuid,$3::uuid,$4::uuid,1,'judged','no','no',
       '[{"stableKey":"must_have:1","modelReading":"not_met","reading":"not_met","evidence":"Led card payment systems."}]'::jsonb,
       '[]'::jsonb,'The profile shows no payment systems work.',
       (select id from app.ai_prompt_versions where capability='autonomous_sourcing_judgement'),
       $5::uuid,$6::uuid,1,'unknown',pg_catalog.now() - interval '40 days'`,
    [roleId, resultId, cycleId, batchId, version, snapshotId],
  );
  // A cycle pins its judge prompt before it judges, so a cycle with a judgement carries it.
  await owner.query(
    `update app.autonomous_sourcing_cycles
        set judgement_prompt_version_id=(select id from app.ai_prompt_versions
          where capability='autonomous_sourcing_judgement' and version_number=1)
      where id=$1::uuid and judgement_prompt_version_id is null`,
    [cycleId],
  );
  await owner.query(
    "update app.autonomous_sourcing_results set status='hidden', reject_sample=true where id=$1::uuid",
    [resultId],
  );
  await owner.query("commit");
  return { personId, resultId, roleId, snapshotId };
}

const approveSql =
  "select outcome, candidacy_id from private.approve_autonomous_sourcing_result($1::uuid,$2::uuid,$3::uuid,$4::uuid,null,'{}'::text[],null,4200,$5::uuid,$6::uuid)";
const redactSql =
  "select redacted_count from private.redact_expired_autonomous_reject_profiles_v3(250, pg_catalog.now())";

async function state(owner: Client, drawn: Drawn) {
  const rows = await as<{
    status: string;
    drawn: boolean;
    redacted: boolean;
    quote: string;
    candidacies: number;
    decisions: number;
    subjects: number;
  }>(
    owner,
    "provena_migrator",
    `select result_row.status, result_row.reject_sample as drawn,
       (snapshot_row.profile_redacted_at is not null) as redacted,
       (select judgement_row.must_have_readings_json -> 0 ->> 'evidence'
          from app.autonomous_sourcing_judgements as judgement_row
         where judgement_row.result_id = result_row.id) as quote,
       (select pg_catalog.count(*) from app.candidacies where role_id=$2::uuid)::integer as candidacies,
       (select pg_catalog.count(*) from app.autonomous_sourcing_review_decisions where role_id=$2::uuid)::integer as decisions,
       (select pg_catalog.count(*) from app.contact_safety_subjects as subject_row
         join app.roles as role_row on role_row.company_id = subject_row.company_id
        where role_row.id=$2::uuid and subject_row.subject_key = $3::text)::integer as subjects
     from app.autonomous_sourcing_results as result_row
     join app.person_profile_snapshots as snapshot_row on snapshot_row.id = result_row.profile_snapshot_id
     where result_row.id=$1::uuid`,
    [drawn.resultId, drawn.roleId, drawn.personId],
  );
  const row = rows.rows[0];
  assert.ok(row);
  return row;
}

/** The approval holds the result first: the redaction never waits and leaves the profile. */
async function approvalFirst(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const drawn = await createDrawnResult(owner, world, "approve-first");
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);

  await first.query("begin");
  await first.query("set local role provena_web");
  const approved = await first.query<{ outcome: string }>(approveSql, [
    world.member,
    world.auth,
    drawn.roleId,
    drawn.resultId,
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(approved.rows[0]?.outcome, "approved");

  // The door skips what is locked, so it answers at once with nothing blanked.
  await second.query("begin");
  await second.query("set local role provena_worker");
  const redacted = await second.query<{ redacted_count: number }>(redactSql);
  assert.equal(await isBlocked(owner, pid.rows[0].pid), false);
  await second.query("commit");
  assert.equal(redacted.rows[0]?.redacted_count, 0);
  await first.query("commit");

  const after = await state(owner, drawn);
  assert.deepEqual(
    [
      after.status,
      after.redacted,
      after.quote,
      after.candidacies,
      after.decisions,
    ],
    ["approved", false, "Led card payment systems.", 1, 1],
  );
  // The result is decided now, so a later run has nothing to do for it.
  const later = await as<{ redacted_count: number }>(
    owner,
    "provena_worker",
    redactSql,
  );
  assert.equal(later.rows[0]?.redacted_count, 0);
  assert.equal((await state(owner, drawn)).redacted, false);
}

/** The redaction holds the result first: the approval waits, then finds nothing to approve. */
async function redactionFirst(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const drawn = await createDrawnResult(owner, world, "redact-first");
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const redacted = await first.query<{ redacted_count: number }>(redactSql);
  assert.ok((redacted.rows[0]?.redacted_count ?? 0) >= 1);

  await second.query("begin");
  await second.query("set local role provena_web");
  const waiting = second.query<{
    outcome: string;
    candidacy_id: string | null;
  }>(approveSql, [
    world.member,
    world.auth,
    drawn.roleId,
    drawn.resultId,
    randomUUID(),
    randomUUID(),
  ]);
  try {
    await blocked(owner, pid.rows[0].pid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const answer = await waiting;
  await second.query("commit");
  assert.equal(answer.rows[0]?.outcome, "not_reviewable");
  assert.equal(answer.rows[0]?.candidacy_id, null);

  const after = await state(owner, drawn);
  assert.deepEqual(
    [
      after.status,
      after.drawn,
      after.redacted,
      after.quote,
      after.candidacies,
      after.decisions,
      after.subjects,
    ],
    ["hidden", false, true, "[redacted]", 0, 0, 0],
  );
}

const careerFactsPayload = JSON.stringify({
  buildStatus: "unreadable",
  currentStintOrdinal: null,
  employerCount: 0,
  historyTruncated: null,
  monthsAtCurrentEmployer: null,
  monthsInCurrentTitle: null,
  monthsSinceLastTitleChange: null,
  promotedIntoCurrentTitleHeuristic: null,
  promotionsAtCurrentEmployerHeuristic: null,
  stints: [],
  titleChangesAtCurrentEmployer: null,
});
const careerWriteSql =
  "select outcome from private.write_person_career_facts($1::uuid,$2::uuid,1,(pg_catalog.date_trunc('month', pg_catalog.now() at time zone 'UTC'))::date,$3::jsonb)";

/** The drawn result's person gets its snapshot as the current one, as the persist door leaves it. */
async function makeCurrent(owner: Client, drawn: Drawn) {
  await as(
    owner,
    "provena_migrator",
    "update app.people set current_profile_snapshot_id=$1::uuid where id=$2::uuid",
    [drawn.snapshotId, drawn.personId],
  );
}

async function careerFactsCount(owner: Client, drawn: Drawn) {
  const rows = await as<{ facts: number }>(
    owner,
    "provena_migrator",
    "select pg_catalog.count(*)::integer as facts from app.person_career_facts where person_id=$1::uuid",
    [drawn.personId],
  );
  return rows.rows[0]?.facts;
}

/**
 * A write holds the profile first: the redaction skips the locked snapshot, answers
 * at once with nothing blanked, and the facts survive.
 */
async function careerWriteFirst(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const drawn = await createDrawnResult(owner, world, "career-write-first");
  await makeCurrent(owner, drawn);
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const written = await first.query<{ outcome: string }>(careerWriteSql, [
    drawn.personId,
    drawn.snapshotId,
    careerFactsPayload,
  ]);
  assert.equal(written.rows[0]?.outcome, "written");

  await second.query("begin");
  await second.query("set local role provena_worker");
  const redacted = await second.query<{ redacted_count: number }>(redactSql);
  assert.equal(await isBlocked(owner, pid.rows[0].pid), false);
  await second.query("commit");
  assert.equal(redacted.rows[0]?.redacted_count, 0);
  await first.query("commit");

  assert.equal(await careerFactsCount(owner, drawn), 1);
  assert.equal((await state(owner, drawn)).redacted, false);
  await as(
    owner,
    "provena_migrator",
    "delete from app.person_career_facts where person_id=$1::uuid",
    [drawn.personId],
  );
}

/**
 * The redaction holds the profile first: the write waits for it, then finds the
 * profile blanked, answers snapshot_redacted and leaves no facts.
 */
async function careerRedactionFirst(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const drawn = await createDrawnResult(owner, world, "career-redact-first");
  await makeCurrent(owner, drawn);
  const pid = await second.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);

  await first.query("begin");
  await first.query("set local role provena_worker");
  const redacted = await first.query<{ redacted_count: number }>(redactSql);
  assert.ok((redacted.rows[0]?.redacted_count ?? 0) >= 1);

  await second.query("begin");
  await second.query("set local role provena_worker");
  const waiting = second.query<{ outcome: string }>(careerWriteSql, [
    drawn.personId,
    drawn.snapshotId,
    careerFactsPayload,
  ]);
  try {
    await blocked(owner, pid.rows[0].pid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting.catch(() => undefined);
    throw error;
  }
  const answer = await waiting;
  await second.query("commit");
  assert.equal(answer.rows[0]?.outcome, "snapshot_redacted");

  assert.equal(await careerFactsCount(owner, drawn), 0);
  assert.equal((await state(owner, drawn)).redacted, true);
}

async function main() {
  if (
    !parseAutonomousRejectRedactionConcurrencyArguments(process.argv.slice(2))
  )
    throw new Error("arguments");
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    await owner.query(
      "grant provena_web, provena_worker to postgres with inherit false, set true",
    );
    const world = await createWorld(owner);
    await approvalFirst(owner, first, second, world);
    await redactionFirst(owner, first, second, world);
    await careerWriteFirst(owner, first, second, world);
    await careerRedactionFirst(owner, first, second, world);
    console.log("Autonomous reject redaction concurrency passed.");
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
    console.error("Autonomous reject redaction concurrency failed.");
    process.exitCode = 1;
  });
}

export {
  createWorld as createAutonomousRedactionFixtureWorld,
  createDrawnResult as createAutonomousRedactionFixtureResult,
};
