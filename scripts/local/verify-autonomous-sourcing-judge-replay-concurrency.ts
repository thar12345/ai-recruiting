import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with real sessions, how the judge replay's writes meet. A dry run runs in a read only
 * transaction and writes nothing. The same request sent twice waits on the idempotency record and then
 * replays the first answer, with one replay and one event. Two different requests meet on the one
 * active replay: the second waits on the unique active key and then answers replay_active, with
 * nothing of it left behind. Two claims meet on the replay's row and the second answers busy. After a
 * lease lapses, a settle and a dead letter meet in both orders and leave one terminal state and one
 * charge. Every block is proven with pg_blocking_pids, never with a sleep. The replays the lane makes
 * run only against fixtures of its own, never replace or activate a prompt row (the active judge
 * prompt is replayed), call no provider and are all ended before the lane returns.
 *
 * PRO-663 adds the learning kind. The same learning request sent twice waits on the idempotency
 * record and replays the first answer, with one replay and one event. Two different learning requests
 * that both pass the unlocked one-active check leave one replay, and the one that waited answers
 * replay_active with its figures and no replay. A learning completion and a dead
 * letter meet on the replay row after the lease lapsed, in both orders, and leave one terminal state and one
 * charge. A Member's learnings edit made while the learning begin door, and then while the learning
 * complete door, is open is never blocked and never changes what the running replay uses: the replay takes
 * no lock on the Role's learnings pointer.
 *
 * PRO-794 adds the fit kind. The same fit request sent twice waits on the idempotency record and
 * replays the first answer, with one replay and one event. A fit request and a prompt request meet on
 * the one active key in both orders: the one that waited answers replay_active and leaves nothing of
 * itself behind. Two fit claims meet on the replay row and the second answers busy. After a lease
 * lapses, a fit settle and a dead letter meet in both orders and leave one terminal state and one
 * charge. The fit judge's prompt row is only read and no provider is called.
 */

export function parseAutonomousSourcingJudgeReplayConcurrencyArguments(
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
    application_name: `provena_judge_replay_${name}`,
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

type Role =
  | "provena_migrator"
  | "provena_release_operator"
  | "provena_web"
  | "provena_worker";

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

const judgePromptId = "a7000000-0000-4000-8000-000000000001";
const policyVersionId = "a5000000-0000-4000-8000-000000000001";

type World = Readonly<{
  auth: string;
  brief: string;
  member: string;
  results: readonly string[];
  role: string;
}>;

const fitPromptId = "ad000000-0000-4000-8000-000000000001";
const seniorityBand = JSON.stringify({
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
});

/**
 * A Company that allowed training use, a Role with an approved Role Brain and two results the engine
 * judged and a Member decided, built as the table owner. Everything carries random identifiers.
 */
async function createWorld(owner: Client): Promise<World> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  const role = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  const cycle = randomUUID();
  const job = randomUUID();
  const target = randomUUID();
  const persona = randomUUID();
  const search = randomUUID();
  const results = [randomUUID(), randomUUID()] as const;
  const companyBrain = randomUUID();
  const companyBrainVersion = randomUUID();
  const brief = randomUUID();
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
      [member, auth, `judge-replay-${member}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic replay company',$2,'UTC',$3::uuid)",
      [company, `judge-replay-${company}`, member],
    );
    await owner.query(
      `insert into app.company_data_use_policies(company_id,training_use,basis_code,effective_from,recorded_by_member_id,recorded_at)
       values($1::uuid,'allowed','onboarding_clause',pg_catalog.now() - interval '30 days',$2::uuid,pg_catalog.now() - interval '30 days')`,
      [company, member],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
       values($1::uuid,$2::uuid,'Synthetic replay role','active','UTC',pg_catalog.now(),$3::uuid)`,
      [role, company, member],
    );
    await owner.query(
      "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
      [brain, role],
    );
    await owner.query(
      `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
       values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid,$5::jsonb)`,
      [version, brain, `replay-lane-${version}`, member, seniorityBand],
    );
    await owner.query(
      `insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id)
       values($1::uuid,'must_have:1','must_have','Runs payment systems',0,'human_authored',$2::uuid),
         ($1::uuid,'must_have:2','must_have','Has led engineers',1,'human_authored',$2::uuid)`,
      [version, member],
    );
    await owner.query(
      `update app.role_brains set current_version_id=$1::uuid, latest_approved_version_id=$1::uuid where id=$2::uuid`,
      [version, brain],
    );
    // A fit replay's brief is built from the Role Brain, the Company Brain and the client stage.
    await owner.query(
      "insert into app.client_company_stages(company_id,headcount,source) values($1::uuid,50,'provider')",
      [company],
    );
    await owner.query(
      "insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)",
      [companyBrain, company],
    );
    await owner.query(
      `insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid)`,
      [
        companyBrainVersion,
        companyBrain,
        `replay-lane-company-${companyBrain}`,
        member,
      ],
    );
    await owner.query(
      "update app.company_brains set current_version_id=$1::uuid where id=$2::uuid",
      [companyBrainVersion, companyBrain],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_briefs(id,role_id,source_kind,role_brain_version_id,company_brain_version_id,client_stage_lock_version,schema_version,brief_json,fingerprint)
       values($1::uuid,$2::uuid,'role_brain',$3::uuid,$4::uuid,
         (select lock_version from app.client_company_stages where company_id=$5::uuid),1,
         jsonb_build_object('schemaVersion',1,
           'role',jsonb_build_object('id',$2::text,'companyId',$5::text,'title','Synthetic replay role'),
           'mustHaves',jsonb_build_array(
             jsonb_build_object('id','m1','sourceKey','must_have:1','text','Runs payment systems'),
             jsonb_build_object('id','m2','sourceKey','must_have:2','text','Has led engineers')),
           'niceToHaves','[]'::jsonb,'antiPatterns','[]'::jsonb,'targetBackgrounds','[]'::jsonb,
           'locationRule','[]'::jsonb,'namedCompanies','[]'::jsonb,
           'seniority',jsonb_build_object('band',$7::jsonb,'texts','[]'::jsonb),
           'company',jsonb_build_object('whatTheyDo','[]'::jsonb,'sellsTo','[]'::jsonb,
             'stageAndFunding','[]'::jsonb,'growth','[]'::jsonb,
             'stage',jsonb_build_object('latestRound',null,'headcount',50,'fundingTotalUsd',null,'growthBasisPoints',null))),
         pg_catalog.md5($6::text) || pg_catalog.md5($6::text || 'x'))`,
      [
        brief,
        role,
        version,
        companyBrainVersion,
        company,
        `replay-lane-brief-${brief}`,
        seniorityBand,
      ],
    );
    await owner.query(
      `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id,completed_at)
       values($1::uuid,'fixture-cycle-job','bulk','autonomous_sourcing_cycle',$2::uuid,'succeeded',1,$3,'{}'::jsonb,$4::uuid,pg_catalog.now() - interval '10 days')`,
      [job, cycle, `replay-lane-${cycle}`, randomUUID()],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_cycles(id,role_id,cycle_number,status,trigger,policy_version_id,role_brain_version_id,job_run_id,judgement_prompt_version_id,queued_count,judged_count,created_at,started_at,completed_at)
       values($1::uuid,$2::uuid,1,'completed','manual',$3::uuid,$4::uuid,$5::uuid,$6::uuid,2,2,pg_catalog.now() - interval '10 days',pg_catalog.now() - interval '10 days',pg_catalog.now() - interval '10 days')`,
      [cycle, role, policyVersionId, version, job, judgePromptId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_target_companies(id,role_id,provider,provider_company_id,name,domain,source_group,status,rank,source_text,source_key,mentioned_in_role_brain_version_id)
       values($1::uuid,$2::uuid,'exa',$3,'Synthetic Target',$4,'mentioned','queued',1,'Synthetic Target',repeat('b',64),$5::uuid)`,
      [target, role, `exa-${target}`, `${target}.example.test`, version],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
       values($1::uuid,$2::uuid,$3::uuid,1,'human_edit',1,
         jsonb_build_object('schemaVersion',1,'company',jsonb_build_object('targetCompanyId',$3::text,'providerCompanyId',$4::text),
           'employment','current','titles',jsonb_build_array('Staff Engineer'),'locations',jsonb_build_array('London'),
           'experienceYears',jsonb_build_object('min',5,'max',12),'minTenureMonths',12,'education',null,
           'sourceGroup','mentioned','rationale','Senior engineers.'),
         'Senior engineers.',$5::uuid,$6::uuid)`,
      [persona, role, target, `exa-${target}`, member, version],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_searches(id,role_id,cycle_id,target_company_id,persona_version_id)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)`,
      [search, role, cycle, target, persona],
    );
    for (const [index, result] of results.entries()) {
      const person = randomUUID();
      const snapshot = randomUUID();
      const batch = randomUUID();
      const judgement = randomUUID();
      const decision = randomUUID();
      await owner.query(
        "insert into app.people(id,full_name) values($1::uuid,$2)",
        [person, `Synthetic Person ${String(index)}`],
      );
      await owner.query(
        `insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,content_checksum,observed_at)
         values($1::uuid,$2::uuid,5,$3,jsonb_build_object('schemaVersion',5,'profileText','Led card payment systems.'),$4,pg_catalog.now() - interval '10 days')`,
        [
          snapshot,
          person,
          `Synthetic Person ${String(index)}`,
          `lane-${snapshot}`,
        ],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,search_id,target_company_id,status,created_at,updated_at)
         values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,'queued',pg_catalog.now() - interval '10 days',pg_catalog.now() - interval '10 days')`,
        [result, role, person, snapshot, cycle, search, target],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,status,result_ids,attempt_count,settled_at)
         values($1::uuid,$2::uuid,$3::uuid,$4,'persisted',array[$5::uuid],1,pg_catalog.now() - interval '10 days')`,
        [batch, role, cycle, index, result],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_judgements(id,role_id,result_id,cycle_id,batch_id,attempt,status,verdict,model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,role_brain_version_id,profile_snapshot_id,projection_version,seniority_fit,created_at)
         values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,1,'judged','strong','strong',
           jsonb_build_array(
             jsonb_build_object('stableKey','must_have:1','modelReading','met','reading','met','evidence','Led card payment systems.'),
             jsonb_build_object('stableKey','must_have:2','modelReading','met','reading','met','evidence','Led card payment systems.')),
           '[]'::jsonb,'Synthetic reason.',$6::uuid,$7::uuid,$8::uuid,1,'unknown',pg_catalog.now() - interval '10 days')`,
        [
          judgement,
          role,
          result,
          cycle,
          batch,
          judgePromptId,
          version,
          snapshot,
        ],
      );
      const opened = await owner.query<{ candidacy_id: string }>(
        `select opened.candidacy_id from private.open_candidacy($1::uuid,$2::uuid,'system',null,null,null,null,'replay-lane',null,pg_catalog.now() - interval '5 days',null,null) as opened`,
        [role, person],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_review_decisions(id,role_id,result_id,person_id,cycle_id,decision,quick_picks,note,judge_verdict,reject_sample,candidacy_id,decided_by_member_id,decided_at,judgement_id)
         values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'approved',array['great_fit'],'Synthetic note','strong',false,$6::uuid,$7::uuid,pg_catalog.now() - interval '5 days',$8::uuid)`,
        [
          decision,
          role,
          result,
          person,
          cycle,
          opened.rows[0]?.candidacy_id,
          member,
          judgement,
        ],
      );
      await owner.query(
        "update app.autonomous_sourcing_results set status='approved' where id=$1::uuid",
        [result],
      );
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return { auth, brief, member, results, role };
}

const requestSql = `select outcome, replay_id as "replayId", was_replayed as "wasReplayed",
    selected_count as "selectedCount"
  from private.request_autonomous_sourcing_judge_replay(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer, $6::bigint, $7::uuid, $8::uuid, $9::boolean)`;

type Requested = Readonly<{
  outcome: string;
  replayId: string | null;
  selectedCount: number | null;
  wasReplayed: boolean;
}>;

function requestValues(
  world: World,
  key: string,
  maxDecisions: number,
  dryRun: boolean,
) {
  return [
    world.member,
    world.auth,
    judgePromptId,
    world.role,
    maxDecisions,
    2_000_000,
    key,
    randomUUID(),
    dryRun,
  ];
}

async function count(owner: Client, sql: string): Promise<number> {
  const result = await as<{ n: string }>(owner, "provena_migrator", sql);
  return Number(result.rows[0]?.n);
}

const replayCount =
  "select count(*)::text as n from app.autonomous_sourcing_judge_replays";
const eventCount =
  "select count(*)::text as n from app.outbox_events where event_type = 'provena/autonomous-sourcing-judge-replay.requested.v1'";
const activeCount =
  "select count(*)::text as n from app.autonomous_sourcing_judge_replays where status in ('queued','judging')";

/** Ends a replay the lane made, so the next scenario may ask for one: claim it and finalize it. */
async function endReplay(owner: Client, replayId: string) {
  const claimed = await as<{ outcome: string; token: string | null }>(
    owner,
    "provena_worker",
    `select outcome, claim_token as token from private.claim_autonomous_sourcing_judge_replay($1::uuid)`,
    [replayId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const finalized = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    "select outcome from private.finalize_autonomous_sourcing_judge_replay($1::uuid, $2::uuid, null)",
    [replayId, claimed.rows[0]?.token],
  );
  assert.equal(finalized.rows[0]?.outcome, "finalized");
}

/** A new replay for the world, claimed, with its first batch begun: its AI run is open. */
async function startedReplay(owner: Client, world: World) {
  const asked = await as<Requested>(
    owner,
    "provena_release_operator",
    requestSql,
    requestValues(world, randomUUID(), 100, false),
  );
  assert.equal(asked.rows[0]?.outcome, "requested");
  const replayId = asked.rows[0]?.replayId as string;
  const claimed = await as<{
    outcome: string;
    token: string;
    pending: readonly { batchId: string }[];
  }>(
    owner,
    "provena_worker",
    `select outcome, claim_token as token, pending_json as pending
     from private.claim_autonomous_sourcing_judge_replay($1::uuid)`,
    [replayId],
  );
  const claim = claimed.rows[0];
  assert.equal(claim?.outcome, "claimed");
  assert.equal(claim?.pending.length, 1);
  const begun = await as<{
    outcome: string;
    batchToken: string;
    runId: string;
    rows: readonly { resultId: string }[];
  }>(
    owner,
    "provena_worker",
    `select outcome, batch_claim_token as "batchToken", ai_run_id as "runId", rows_json as rows
     from private.begin_autonomous_sourcing_judge_replay_batch($1::uuid, $2::uuid, $3::uuid)`,
    [replayId, claim?.token, claim?.pending[0]?.batchId],
  );
  const attempt = begun.rows[0];
  assert.equal(attempt?.outcome, "admitted");
  return {
    batchId: claim?.pending[0]?.batchId as string,
    batchToken: attempt?.batchToken as string,
    claimToken: claim?.token as string,
    replayId,
    rows: attempt?.rows.map((row) => row.resultId) ?? [],
    runId: attempt?.runId as string,
  };
}

function settleRows(resultIds: readonly string[]) {
  return JSON.stringify(
    resultIds.map((resultId) => ({
      antiPatternKeys: [],
      invalidReason: null,
      modelVerdict: "strong",
      readings: [
        { reading: "met", stableKey: "must_have:1" },
        { reading: "met", stableKey: "must_have:2" },
      ],
      resultId,
      status: "judged",
      verdict: "strong",
    })),
  );
}

const settleSql = `select outcome from private.settle_autonomous_sourcing_judge_replay_batch(
  $1::uuid, $2::uuid, $3::uuid, 'answered', $4::jsonb, null, 9000, 1500, 40000, 'calculated')`;
const deadLetterSql =
  "select outcome from private.dead_letter_autonomous_sourcing_judge_replay($1::uuid)";

async function lapse(owner: Client, replayId: string) {
  await as(
    owner,
    "provena_migrator",
    `update app.job_runs set lease_expires_at = pg_catalog.now() - interval '1 minute'
     where id = (select job_run_id from app.autonomous_sourcing_judge_replays where id = $1::uuid)`,
    [replayId],
  );
}

async function replayState(owner: Client, replayId: string) {
  const state = await as<{ state: string }>(
    owner,
    "provena_migrator",
    `select replay_row.status || ':' || coalesce(replay_row.error_code, '-') || ':' || replay_row.cost_micro_usd::text
       || ':' || job_row.status::text
     as state
     from app.autonomous_sourcing_judge_replays as replay_row
     join app.job_runs as job_row on job_row.id = replay_row.job_run_id
     where replay_row.id = $1::uuid`,
    [replayId],
  );
  return state.rows[0]?.state;
}

// ---------------------------------------------------------------------------
// PRO-794. The fit kind
// ---------------------------------------------------------------------------

const fitRequestSql = `select outcome, replay_id as "replayId", outbox_event_id as "outboxEventId",
    was_replayed as "wasReplayed", selected_count as "selectedCount",
    estimated_batch_count as "estimatedBatchCount",
    estimated_max_model_calls as "estimatedMaxModelCalls"
  from private.request_autonomous_sourcing_fit_judge_replay(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer, $6::bigint, $7::integer, $8::uuid, $9::uuid,
    $10::boolean)`;

type FitRequested = Readonly<{
  estimatedBatchCount: number | null;
  estimatedMaxModelCalls: number | null;
  outboxEventId: string | null;
  outcome: string;
  replayId: string | null;
  selectedCount: number | null;
  wasReplayed: boolean;
}>;

/** Two decisions are eligible, so the most calls are eight: four for each. */
const fitAcceptedCalls = 8;

function fitRequestValues(
  world: World,
  key: string,
  maxDecisions: number,
  dryRun: boolean,
) {
  return [
    world.member,
    world.auth,
    fitPromptId,
    world.role,
    maxDecisions,
    5_000_000,
    dryRun ? null : fitAcceptedCalls,
    key,
    randomUUID(),
    dryRun,
  ];
}

const fitEventCount =
  "select count(*)::text as n from app.outbox_events where event_type = 'provena/autonomous-sourcing-fit-judge-replay.requested.v1'";

const fitClaimSql =
  "select outcome, claim_token as token, brief_id as brief, pending_json as pending from private.claim_autonomous_sourcing_fit_judge_replay($1::uuid)";

/** Ends a fit replay the lane made: claim it and finalize it. */
async function endFitReplay(owner: Client, replayId: string) {
  const claimed = await as<{ outcome: string; token: string | null }>(
    owner,
    "provena_worker",
    fitClaimSql,
    [replayId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const finalized = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    "select outcome from private.finalize_autonomous_sourcing_fit_judge_replay($1::uuid, $2::uuid, null)",
    [replayId, claimed.rows[0]?.token],
  );
  assert.equal(finalized.rows[0]?.outcome, "finalized");
}

/** A new fit replay for the world, claimed and pinned to the Role's brief, with its first call begun. */
async function startedFitReplay(owner: Client, world: World) {
  const asked = await as<FitRequested>(
    owner,
    "provena_release_operator",
    fitRequestSql,
    fitRequestValues(world, randomUUID(), 100, false),
  );
  assert.equal(asked.rows[0]?.outcome, "requested");
  const replayId = asked.rows[0]?.replayId as string;
  const claimed = await as<{
    outcome: string;
    token: string;
    pending: readonly { batchId: string; resultId: string }[];
  }>(owner, "provena_worker", fitClaimSql, [replayId]);
  const claim = claimed.rows[0];
  assert.equal(claim?.outcome, "claimed");
  assert.equal(claim?.pending.length, 2, "one decided profile to a batch");
  const pinned = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    "select outcome from private.pin_autonomous_sourcing_fit_judge_replay_brief($1::uuid, $2::uuid, $3::uuid)",
    [replayId, claim?.token, world.brief],
  );
  assert.equal(pinned.rows[0]?.outcome, "pinned");
  const released = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    "select outcome from private.release_autonomous_sourcing_judge_replay($1::uuid, $2::uuid)",
    [replayId, claim?.token],
  );
  assert.equal(released.rows[0]?.outcome, "released");
  const reclaimed = await as<{ outcome: string; token: string }>(
    owner,
    "provena_worker",
    fitClaimSql,
    [replayId],
  );
  assert.equal(reclaimed.rows[0]?.outcome, "claimed");
  const begun = await as<{
    outcome: string;
    batchToken: string;
    runId: string;
    resultId: string;
  }>(
    owner,
    "provena_worker",
    `select outcome, batch_claim_token as "batchToken", ai_run_id as "runId", result_id as "resultId"
     from private.begin_autonomous_sourcing_fit_judge_replay_batch($1::uuid, $2::uuid, $3::uuid, null)`,
    [replayId, reclaimed.rows[0]?.token, claim?.pending[0]?.batchId],
  );
  const attempt = begun.rows[0];
  assert.equal(attempt?.outcome, "admitted");
  return {
    batchId: claim?.pending[0]?.batchId as string,
    batchToken: attempt?.batchToken as string,
    replayId,
    resultId: attempt?.resultId as string,
    runId: attempt?.runId as string,
  };
}

function fitJudgedRow(resultId: string) {
  return JSON.stringify({
    antiPatternHitKeys: [],
    confidence: "high",
    fitRank: 0,
    modelVerdict: "strong",
    mustHaves: [
      { basis: "stated", key: "must_have:1", reading: "met" },
      { basis: "stated", key: "must_have:2", reading: "met" },
    ],
    resultId,
    status: "judged",
    turns: 1,
    verdict: "strong",
  });
}

const fitSettleSql = `select outcome from private.settle_autonomous_sourcing_fit_judge_replay_batch(
  $1::uuid, $2::uuid, $3::uuid, 'answered', $4::jsonb, null, null, 9000, 1500, 40000, 'calculated')`;

// ---------------------------------------------------------------------------
// PRO-663. The learning kind
// ---------------------------------------------------------------------------

const learningPromptId = "a9000000-0000-4000-8000-000000000001";

type LearningWorld = Readonly<{
  auth: string;
  baseVersion: string;
  humanLines: readonly { id: string; text: string }[];
  member: string;
  role: string;
}>;

const zeroCounts = JSON.stringify({
  droppedDismissed: 0,
  droppedDuplicate: 0,
  droppedMixedOutcome: 0,
  droppedOverLimit: 0,
  droppedPersonalData: 0,
  droppedProtected: 0,
  droppedUncited: 0,
  examplesFilled: 0,
  humanLinesScreenedOut: 0,
});

/**
 * A Company that allowed training use, a Role with an approved Role Brain and a learnings version of two
 * human lines, a training cycle with four decided results and a test cycle, created later, that pinned
 * those learnings and has two results decided after it began. Built as the table owner, with random
 * identifiers.
 */
async function createLearningWorld(owner: Client): Promise<LearningWorld> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = randomUUID();
  const role = randomUUID();
  const brain = randomUUID();
  const version = randomUUID();
  const baseVersion = randomUUID();
  const target = randomUUID();
  const persona = randomUUID();
  const humanLines = [
    { id: randomUUID(), text: "Prefer people who have run payments" },
    { id: randomUUID(), text: "Staff level beats years of experience" },
  ] as const;
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
      [member, auth, `learning-replay-${member}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic learning replay company',$2,'UTC',$3::uuid)",
      [company, `learning-replay-${company}`, member],
    );
    await owner.query(
      `insert into app.company_data_use_policies(company_id,training_use,basis_code,effective_from,recorded_by_member_id,recorded_at)
       values($1::uuid,'allowed','onboarding_clause',pg_catalog.now() - interval '60 days',$2::uuid,pg_catalog.now() - interval '60 days')`,
      [company, member],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id)
       values($1::uuid,$2::uuid,'Synthetic learning replay role','active','UTC',pg_catalog.now(),$3::uuid)`,
      [role, company, member],
    );
    await owner.query(
      "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
      [brain, role],
    );
    await owner.query(
      `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values($1::uuid,$2::uuid,1,'human_edit',1,$3,'{}'::jsonb,$4::uuid)`,
      [version, brain, `learning-lane-${version}`, member],
    );
    await owner.query(
      `insert into app.role_brain_items(role_brain_version_id,stable_key,section,display_text,ordinal,origin_kind,created_by_member_id)
       values($1::uuid,'must_have:1','must_have','Runs payment systems',0,'human_authored',$2::uuid),
         ($1::uuid,'must_have:2','must_have','Has led engineers',1,'human_authored',$2::uuid)`,
      [version, member],
    );
    await owner.query(
      `update app.role_brains set current_version_id=$1::uuid, latest_approved_version_id=$1::uuid where id=$2::uuid`,
      [version, brain],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_learning_versions(id,role_id,version_number,source,policy_version_id,created_by_member_id,line_count,created_at)
       values($1::uuid,$2::uuid,1,'human_edit',$3::uuid,$4::uuid,2,pg_catalog.now() - interval '30 days')`,
      [baseVersion, role, policyVersionId, member],
    );
    for (const [ordinal, line] of humanLines.entries()) {
      await owner.query(
        `insert into app.autonomous_sourcing_learning_lines(id,role_id,learnings_version_id,ordinal,stable_key,display_text,origin_kind,created_by_member_id)
         values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,'human',$7::uuid)`,
        [
          line.id,
          role,
          baseVersion,
          ordinal,
          `human:${String(ordinal)}`,
          line.text,
          member,
        ],
      );
    }
    await owner.query(
      "insert into app.autonomous_sourcing_learnings(role_id,current_version_id,lock_version) values($1::uuid,$2::uuid,1)",
      [role, baseVersion],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_target_companies(id,role_id,provider,provider_company_id,name,domain,source_group,status,rank,source_text,source_key,mentioned_in_role_brain_version_id)
       values($1::uuid,$2::uuid,'exa',$3,'Synthetic Target',$4,'mentioned','queued',1,'Synthetic Target',repeat('b',64),$5::uuid)`,
      [target, role, `exa-${target}`, `${target}.example.test`, version],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
       values($1::uuid,$2::uuid,$3::uuid,1,'human_edit',1,
         jsonb_build_object('schemaVersion',1,'company',jsonb_build_object('targetCompanyId',$3::text,'providerCompanyId',$4::text),
           'employment','current','titles',jsonb_build_array('Staff Engineer'),'locations',jsonb_build_array('London'),
           'experienceYears',jsonb_build_object('min',5,'max',12),'minTenureMonths',12,'education',null,
           'sourceGroup','mentioned','rationale','Senior engineers.'),
         'Senior engineers.',$5::uuid,$6::uuid)`,
      [persona, role, target, `exa-${target}`, member, version],
    );
    const cycles = [
      { age: 20, learnings: null, number: 1, results: 4 },
      { age: 10, learnings: baseVersion, number: 2, results: 2 },
    ] as const;
    for (const cycle of cycles) {
      const cycleId = randomUUID();
      const job = randomUUID();
      const search = randomUUID();
      await owner.query(
        `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,idempotency_key,input_json,correlation_id,completed_at)
         values($1::uuid,'fixture-cycle-job','bulk','autonomous_sourcing_cycle',$2::uuid,'succeeded',1,$3,'{}'::jsonb,$4::uuid,pg_catalog.now() - make_interval(days => $5::integer))`,
        [job, cycleId, `learning-lane-${cycleId}`, randomUUID(), cycle.age],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_cycles(id,role_id,cycle_number,status,trigger,policy_version_id,role_brain_version_id,learnings_version_id,job_run_id,judgement_prompt_version_id,queued_count,judged_count,created_at,started_at,completed_at,reject_sample_drawn_at)
         values($1::uuid,$2::uuid,$3,'completed','manual',$4::uuid,$5::uuid,$6::uuid,$7::uuid,$8::uuid,$9,$9,
           pg_catalog.now() - make_interval(days => $10::integer),pg_catalog.now() - make_interval(days => $10::integer),
           pg_catalog.now() - make_interval(days => $10::integer),pg_catalog.now() - make_interval(days => $10::integer))`,
        [
          cycleId,
          role,
          cycle.number,
          policyVersionId,
          version,
          cycle.learnings,
          job,
          judgePromptId,
          cycle.results,
          cycle.age,
        ],
      );
      await owner.query(
        `insert into app.autonomous_sourcing_searches(id,role_id,cycle_id,target_company_id,persona_version_id)
         values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)`,
        [search, role, cycleId, target, persona],
      );
      for (let index = 0; index < cycle.results; index += 1) {
        const result = randomUUID();
        const person = randomUUID();
        const snapshot = randomUUID();
        const batch = randomUUID();
        const judgement = randomUUID();
        const decision = randomUUID();
        // Training decisions are made soon after the training cycle, test decisions long after the test
        // cycle began: every one of the second kind is after the cut-off, every one of the first before it.
        const decidedDaysAgo = cycle.number === 1 ? 19 : 5;
        const outcome = index % 2 === 0 ? "approved" : "rejected";
        await owner.query(
          "insert into app.people(id,full_name) values($1::uuid,$2)",
          [person, `Synthetic Person ${String(index)}`],
        );
        await owner.query(
          `insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,content_checksum,observed_at)
           values($1::uuid,$2::uuid,5,$3,jsonb_build_object('schemaVersion',5,'profileText','Led card payment systems.'),$4,pg_catalog.now() - make_interval(days => $5::integer))`,
          [
            snapshot,
            person,
            `Synthetic Person ${String(index)}`,
            `lane-${snapshot}`,
            cycle.age - 1,
          ],
        );
        await owner.query(
          `insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,search_id,target_company_id,status,created_at,updated_at)
           values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,'queued',pg_catalog.now() - make_interval(days => $8::integer),pg_catalog.now() - make_interval(days => $8::integer))`,
          [
            result,
            role,
            person,
            snapshot,
            cycleId,
            search,
            target,
            cycle.age - 1,
          ],
        );
        await owner.query(
          `insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,status,result_ids,attempt_count,settled_at)
           values($1::uuid,$2::uuid,$3::uuid,$4,'persisted',array[$5::uuid],1,pg_catalog.now() - make_interval(days => $6::integer))`,
          [batch, role, cycleId, index, result, cycle.age - 1],
        );
        await owner.query(
          `insert into app.autonomous_sourcing_judgements(id,role_id,result_id,cycle_id,batch_id,attempt,status,verdict,model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,role_brain_version_id,learnings_version_id,profile_snapshot_id,projection_version,created_at)
           values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,1,'judged','strong','strong',
             jsonb_build_array(
               jsonb_build_object('stableKey','must_have:1','modelReading','met','reading','met','evidence','Led card payment systems.'),
               jsonb_build_object('stableKey','must_have:2','modelReading','met','reading','met','evidence','Led card payment systems.')),
             '[]'::jsonb,'Synthetic reason.',$6::uuid,$7::uuid,$8::uuid,$9::uuid,1,pg_catalog.now() - make_interval(days => $10::integer))`,
          [
            judgement,
            role,
            result,
            cycleId,
            batch,
            judgePromptId,
            version,
            cycle.learnings,
            snapshot,
            cycle.age - 1,
          ],
        );
        const opened =
          outcome === "approved"
            ? await owner.query<{ candidacy_id: string }>(
                `select opened.candidacy_id from private.open_candidacy($1::uuid,$2::uuid,'system',null,null,null,null,'learning-replay-lane',null,pg_catalog.now() - make_interval(days => $3::integer),null,null) as opened`,
                [role, person, decidedDaysAgo],
              )
            : null;
        await owner.query(
          `insert into app.autonomous_sourcing_review_decisions(id,role_id,result_id,person_id,cycle_id,decision,quick_picks,note,judge_verdict,reject_sample,candidacy_id,decided_by_member_id,decided_at,judgement_id)
           values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6,$7::text[],'Synthetic note','strong',false,$8::uuid,$9::uuid,pg_catalog.now() - make_interval(days => $10::integer),$11::uuid)`,
          [
            decision,
            role,
            result,
            person,
            cycleId,
            outcome,
            outcome === "approved" ? ["great_fit"] : ["wrong_level"],
            opened?.rows[0]?.candidacy_id ?? null,
            member,
            decidedDaysAgo,
            judgement,
          ],
        );
        await owner.query(
          "update app.autonomous_sourcing_results set status=$2 where id=$1::uuid",
          [result, outcome],
        );
      }
    }
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return { auth, baseVersion, humanLines, member, role };
}

const learningRequestSql = `select outcome, replay_id as "replayId", was_replayed as "wasReplayed",
    max_model_calls as "maxModelCalls"
  from private.request_autonomous_sourcing_learning_replay(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer, $6::integer, $7::bigint, $8::integer,
    $9::uuid, $10::uuid, $11::boolean)`;

const learningRaceSql = `select outcome, replay_id as "replayId", outbox_event_id as "outboxEventId",
    test_cycle_number as "testCycleNumber", training_cycle_number as "trainingCycleNumber",
    cutoff_at as "cutoffAt", selected_count as "selectedCount",
    estimated_batch_count as "estimatedBatchCount", max_model_calls as "maxModelCalls",
    was_replayed as "wasReplayed"
  from private.request_autonomous_sourcing_learning_replay(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::integer, $6::integer, $7::bigint, $8::integer,
    $9::uuid, $10::uuid, $11::boolean)`;

type LearningRaceAnswer = Readonly<{
  cutoffAt: Date | null;
  estimatedBatchCount: number | null;
  maxModelCalls: number | null;
  outboxEventId: string | null;
  outcome: string;
  replayId: string | null;
  selectedCount: number | null;
  testCycleNumber: number | null;
  trainingCycleNumber: number | null;
  wasReplayed: boolean;
}>;

type LearningRequested = Readonly<{
  maxModelCalls: number | null;
  outcome: string;
  replayId: string | null;
  wasReplayed: boolean;
}>;

function learningRequestValues(world: LearningWorld, key: string) {
  return [
    world.member,
    world.auth,
    learningPromptId,
    world.role,
    null,
    100,
    5_000_000,
    100,
    key,
    randomUUID(),
    false,
  ];
}

/** A learning replay requested, claimed and begun: its learning attempt is open. */
async function startedLearning(owner: Client, world: LearningWorld) {
  const asked = await as<LearningRequested>(
    owner,
    "provena_release_operator",
    learningRequestSql,
    learningRequestValues(world, randomUUID()),
  );
  assert.equal(asked.rows[0]?.outcome, "requested");
  const replayId = asked.rows[0]?.replayId as string;
  const claimed = await as<{ outcome: string; token: string }>(
    owner,
    "provena_worker",
    "select outcome, claim_token as token from private.claim_autonomous_sourcing_judge_replay($1::uuid)",
    [replayId],
  );
  assert.equal(claimed.rows[0]?.outcome, "claimed");
  const claimToken = claimed.rows[0]?.token as string;
  const begun = await as<{ outcome: string; runId: string }>(
    owner,
    "provena_worker",
    `select outcome, ai_run_id as "runId"
     from private.begin_autonomous_sourcing_judge_replay_learning($1::uuid, $2::uuid)`,
    [replayId, claimToken],
  );
  assert.equal(begun.rows[0]?.outcome, "admitted");
  return { claimToken, replayId, runId: begun.rows[0]?.runId as string };
}

const beginLearningSql = `select outcome from private.begin_autonomous_sourcing_judge_replay_learning($1::uuid, $2::uuid)`;
const completeLearningSql = `select outcome from private.complete_autonomous_sourcing_judge_replay_learning(
  $1::uuid, $2::uuid, $3::uuid, $4::jsonb, $5::jsonb, 9000, 1500, 30000, 'calculated')`;

/** The examples that cover each kind the replay's snapshot holds: one reference for each. */
async function coveringExamples(owner: Client, replayId: string) {
  const picked = await as<{ ref: number }>(
    owner,
    "provena_migrator",
    `select min(ref_number)::integer as ref from app.autonomous_sourcing_replay_training_decisions
     where replay_id = $1::uuid group by kind order by min(ref_number)`,
    [replayId],
  );
  return picked.rows.map((row) => row.ref);
}

function validAnswer(examples: readonly number[]) {
  return JSON.stringify({ examples, lines: [] });
}

/** Ends a learning replay under the claim that began it. */
async function finalizeWith(
  owner: Client,
  replayId: string,
  claimToken: string,
) {
  const finalized = await as<{ outcome: string }>(
    owner,
    "provena_worker",
    "select outcome from private.finalize_autonomous_sourcing_judge_replay($1::uuid, $2::uuid, null)",
    [replayId, claimToken],
  );
  assert.equal(finalized.rows[0]?.outcome, "finalized");
}

async function completesWithin<T>(work: Promise<T>, milliseconds: number) {
  const timer = new Promise<never>((_resolve, reject) =>
    setTimeout(() => reject(new Error("The edit was blocked.")), milliseconds),
  );
  return Promise.race([work, timer]);
}

const editSql = `select outcome, version_id as "versionId", lock_version::text as "lockVersion"
  from private.edit_autonomous_sourcing_learnings(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::int8, $6::jsonb, $7::uuid, $8::uuid)`;

/** A Member's edit of the Role's learnings through the real door, adding one line to the current ones. */
async function memberEdit(
  connection: Client,
  world: LearningWorld,
  current: Readonly<{
    lines: readonly { id: string; text: string }[];
    lock: number;
    version: string;
  }>,
  addedText: string,
) {
  const lines = [
    ...current.lines.map((line) => ({
      sourceLineId: line.id,
      text: line.text,
    })),
    { sourceLineId: null, text: addedText },
  ];
  const edited = await as<{
    lockVersion: string;
    outcome: string;
    versionId: string;
  }>(connection, "provena_web", editSql, [
    world.member,
    world.auth,
    world.role,
    current.version,
    current.lock,
    JSON.stringify(lines),
    randomUUID(),
    randomUUID(),
  ]);
  assert.equal(edited.rows[0]?.outcome, "edited");
  return edited.rows[0]!;
}

async function currentLines(owner: Client, role: string) {
  const state = await as<{ id: string; text: string }>(
    owner,
    "provena_migrator",
    `select line_row.id::text as id, line_row.display_text as text
     from app.autonomous_sourcing_learnings as pointer_row
     join app.autonomous_sourcing_learning_lines as line_row
       on line_row.learnings_version_id = pointer_row.current_version_id and line_row.role_id = pointer_row.role_id
     where pointer_row.role_id = $1::uuid order by line_row.ordinal`,
    [role],
  );
  return state.rows;
}

async function main() {
  if (
    !parseAutonomousSourcingJudgeReplayConcurrencyArguments(
      process.argv.slice(2),
    )
  ) {
    throw new Error("Refusing without the disposable local confirmation.");
  }
  const owner = client("owner");
  const first = client("first");
  const second = client("second");
  await Promise.all([owner.connect(), first.connect(), second.connect()]);
  try {
    await owner.query(
      "grant provena_release_operator, provena_web, provena_worker to postgres with inherit false, set true",
    );
    const world = await createWorld(owner);
    const [baselineReplays, baselineEvents] = [
      await count(owner, replayCount),
      await count(owner, eventCount),
    ];
    assert.equal(
      await count(owner, activeCount),
      0,
      "no replay is active before the lane",
    );

    // A dry run is a read only transaction and writes nothing.
    await first.query("begin read only");
    await first.query("set local role provena_release_operator");
    const dry = await first.query<Requested>(
      requestSql,
      requestValues(world, randomUUID(), 100, true),
    );
    await first.query("rollback");
    assert.equal(dry.rows[0]?.outcome, "estimated");
    assert.equal(dry.rows[0]?.selectedCount, 2);
    assert.equal(await count(owner, replayCount), baselineReplays);
    assert.equal(await count(owner, eventCount), baselineEvents);

    // The same request, sent twice, meets on the idempotency record.
    const key = randomUUID();
    await first.query("begin");
    await first.query("set local role provena_release_operator");
    const winner = await first.query<Requested>(
      requestSql,
      requestValues(world, key, 100, false),
    );
    assert.equal(winner.rows[0]?.outcome, "requested");
    const replayId = winner.rows[0]?.replayId as string;
    await second.query("begin");
    await second.query("set local role provena_release_operator");
    const secondPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const duplicate = second.query<Requested>(requestSql, [
      world.member,
      world.auth,
      judgePromptId,
      world.role,
      100,
      2_000_000,
      key,
      randomUUID(),
      false,
    ]);
    await blocked(owner, secondPid.rows[0]?.pid as number);
    await first.query("commit");
    const replayed = await duplicate;
    await second.query("commit");
    assert.equal(replayed.rows[0]?.outcome, "replayed");
    assert.equal(replayed.rows[0]?.replayId, replayId);
    assert.equal(replayed.rows[0]?.wasReplayed, true);
    assert.equal(await count(owner, replayCount), baselineReplays + 1);
    assert.equal(await count(owner, eventCount), baselineEvents + 1);
    await endReplay(owner, replayId);

    // Two different requests meet on the one active replay.
    await first.query("begin");
    await first.query("set local role provena_release_operator");
    const firstAsk = await first.query<Requested>(
      requestSql,
      requestValues(world, randomUUID(), 10, false),
    );
    assert.equal(firstAsk.rows[0]?.outcome, "requested");
    await second.query("begin");
    await second.query("set local role provena_release_operator");
    const racerPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const loserKey = randomUUID();
    const loser = second.query<Requested>(
      requestSql,
      requestValues(world, loserKey, 20, false),
    );
    await blocked(owner, racerPid.rows[0]?.pid as number);
    await first.query("commit");
    const refused = await loser;
    await second.query("commit");
    assert.equal(refused.rows[0]?.outcome, "replay_active");
    assert.equal(await count(owner, activeCount), 1);
    assert.equal(await count(owner, replayCount), baselineReplays + 2);
    assert.equal(await count(owner, eventCount), baselineEvents + 2);
    const recorded = await as<{ state: string }>(
      owner,
      "provena_migrator",
      `select status || ':' || (response_json ->> 'outcome') as state from app.idempotency_records
       where scope = 'autonomous_sourcing.judge_replay' and idempotency_key = $1`,
      [loserKey],
    );
    assert.equal(recorded.rows[0]?.state, "failed:replay_active");
    await endReplay(owner, firstAsk.rows[0]?.replayId as string);

    // Two claims meet on the replay's row.
    const claimedReplay = await as<Requested>(
      owner,
      "provena_release_operator",
      requestSql,
      requestValues(world, randomUUID(), 100, false),
    );
    const claimTarget = claimedReplay.rows[0]?.replayId as string;
    const claimSql =
      "select outcome, claim_token as token from private.claim_autonomous_sourcing_judge_replay($1::uuid)";
    await first.query("begin");
    await first.query("set local role provena_worker");
    const claim = await first.query<{ outcome: string; token: string | null }>(
      claimSql,
      [claimTarget],
    );
    assert.equal(claim.rows[0]?.outcome, "claimed");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const claimerPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const contender = second.query<{ outcome: string }>(claimSql, [
      claimTarget,
    ]);
    await blocked(owner, claimerPid.rows[0]?.pid as number);
    await first.query("commit");
    const busy = await contender;
    await second.query("commit");
    assert.equal(busy.rows[0]?.outcome, "busy");
    const holder = await as<{ held: boolean }>(
      owner,
      "provena_migrator",
      `select job_row.claim_token = $2::uuid as held from app.autonomous_sourcing_judge_replays as replay_row
       join app.job_runs as job_row on job_row.id = replay_row.job_run_id where replay_row.id = $1::uuid`,
      [claimTarget, claim.rows[0]?.token],
    );
    assert.equal(holder.rows[0]?.held, true, "the first claim holds the job");
    await lapse(owner, claimTarget);
    assert.equal(
      (
        await as<{ outcome: string }>(owner, "provena_worker", deadLetterSql, [
          claimTarget,
        ])
      ).rows[0]?.outcome,
      "dead_lettered",
    );

    // A settle that gets the replay first, then the dead letter after the lease lapsed: one charge.
    const settleFirst = await startedReplay(owner, world);
    await lapse(owner, settleFirst.replayId);
    await first.query("begin");
    await first.query("set local role provena_worker");
    const settled = await first.query<{ outcome: string }>(settleSql, [
      settleFirst.batchId,
      settleFirst.batchToken,
      settleFirst.runId,
      settleRows(settleFirst.rows),
    ]);
    assert.equal(settled.rows[0]?.outcome, "settled");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const lateDeadLetterPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const lateDeadLetter = second.query<{ outcome: string }>(deadLetterSql, [
      settleFirst.replayId,
    ]);
    await blocked(owner, lateDeadLetterPid.rows[0]?.pid as number);
    await first.query("commit");
    assert.equal((await lateDeadLetter).rows[0]?.outcome, "dead_lettered");
    await second.query("commit");
    assert.equal(
      await replayState(owner, settleFirst.replayId),
      "failed:workflow_retries_exhausted:40000:dead_lettered",
      "one terminal state, and the one call that was paid for is charged once",
    );

    // A dead letter that gets the replay first, then the settle of the attempt it interrupted: one charge.
    const deadFirst = await startedReplay(owner, world);
    await lapse(owner, deadFirst.replayId);
    await first.query("begin");
    await first.query("set local role provena_worker");
    const dead = await first.query<{ outcome: string }>(deadLetterSql, [
      deadFirst.replayId,
    ]);
    assert.equal(dead.rows[0]?.outcome, "dead_lettered");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const lateSettlePid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const lateSettle = second.query<{ outcome: string }>(settleSql, [
      deadFirst.batchId,
      deadFirst.batchToken,
      deadFirst.runId,
      settleRows(deadFirst.rows),
    ]);
    await blocked(owner, lateSettlePid.rows[0]?.pid as number);
    await first.query("commit");
    assert.equal((await lateSettle).rows[0]?.outcome, "stale");
    await second.query("commit");
    assert.equal(
      await replayState(owner, deadFirst.replayId),
      "failed:workflow_retries_exhausted:200000:dead_lettered",
      "one terminal state, and the interrupted call is charged one reserve and never settled again",
    );
    // PRO-663. The learning kind.
    const learning = await createLearningWorld(owner);
    const baselineLearningReplays = await count(owner, replayCount);
    const baselineLearningEvents = await count(owner, eventCount);

    // The same learning request, sent twice, meets on the idempotency record.
    const learningKey = randomUUID();
    await first.query("begin");
    await first.query("set local role provena_release_operator");
    const learningWinner = await first.query<LearningRequested>(
      learningRequestSql,
      learningRequestValues(learning, learningKey),
    );
    assert.equal(learningWinner.rows[0]?.outcome, "requested");
    const learningReplayId = learningWinner.rows[0]?.replayId as string;
    await second.query("begin");
    await second.query("set local role provena_release_operator");
    const learningDuplicatePid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const learningDuplicate = second.query<LearningRequested>(
      learningRequestSql,
      learningRequestValues(learning, learningKey),
    );
    await blocked(owner, learningDuplicatePid.rows[0]?.pid as number);
    await first.query("commit");
    const learningReplayed = await learningDuplicate;
    await second.query("commit");
    assert.equal(learningReplayed.rows[0]?.outcome, "replayed");
    assert.equal(learningReplayed.rows[0]?.replayId, learningReplayId);
    assert.equal(learningReplayed.rows[0]?.wasReplayed, true);
    assert.equal(
      await count(owner, replayCount),
      baselineLearningReplays + 1,
      "one learning replay",
    );
    assert.equal(
      await count(owner, eventCount),
      baselineLearningEvents + 1,
      "and one event",
    );
    await endReplay(owner, learningReplayId);

    // Two different learning requests both pass the unlocked one-active check. The second waits on the
    // first's insert, then meets the one-active key and answers replay_active with the figures it had
    // worked out and no replay or event: the answer the operator command reads.
    const beforeRace = await count(owner, replayCount);
    await first.query("begin");
    await first.query("set local role provena_release_operator");
    const raceWinner = await first.query<LearningRequested>(
      learningRequestSql,
      learningRequestValues(learning, randomUUID()),
    );
    assert.equal(raceWinner.rows[0]?.outcome, "requested");
    await second.query("begin");
    await second.query("set local role provena_release_operator");
    const raceLoserPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const raceLoser = second.query<LearningRaceAnswer>(
      learningRaceSql,
      learningRequestValues(learning, randomUUID()),
    );
    await blocked(owner, raceLoserPid.rows[0]?.pid as number);
    await first.query("commit");
    const lost = (await raceLoser).rows[0];
    await second.query("commit");
    assert.equal(lost?.outcome, "replay_active");
    assert.equal(lost?.replayId, null, "no replay for the loser");
    assert.equal(lost?.outboxEventId, null, "and no event");
    assert.equal(lost?.wasReplayed, false);
    for (const figure of [
      lost?.testCycleNumber,
      lost?.trainingCycleNumber,
      lost?.cutoffAt,
      lost?.selectedCount,
      lost?.estimatedBatchCount,
      lost?.maxModelCalls,
    ]) {
      assert.notEqual(
        figure,
        null,
        "the loser keeps the figures it worked out",
      );
    }
    assert.equal(
      await count(owner, replayCount),
      beforeRace + 1,
      "one learning replay from the two requests",
    );
    await endReplay(owner, raceWinner.rows[0]?.replayId as string);

    // A learning completion that gets the replay first, then the dead letter after the lease lapsed:
    // one terminal state and one charge.
    const completeFirst = await startedLearning(owner, learning);
    await lapse(owner, completeFirst.replayId);
    await first.query("begin");
    await first.query("set local role provena_worker");
    const completion = await first.query<{ outcome: string }>(
      completeLearningSql,
      [
        completeFirst.replayId,
        completeFirst.claimToken,
        completeFirst.runId,
        validAnswer(await coveringExamples(owner, completeFirst.replayId)),
        zeroCounts,
      ],
    );
    assert.equal(
      completion.rows[0]?.outcome,
      "stale",
      "a completion after the lease lapsed keeps nothing",
    );
    await second.query("begin");
    await second.query("set local role provena_worker");
    const lateLearningDeadLetterPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const lateLearningDeadLetter = second.query<{ outcome: string }>(
      deadLetterSql,
      [completeFirst.replayId],
    );
    await blocked(owner, lateLearningDeadLetterPid.rows[0]?.pid as number);
    await first.query("commit");
    assert.equal(
      (await lateLearningDeadLetter).rows[0]?.outcome,
      "dead_lettered",
    );
    await second.query("commit");
    assert.equal(
      await replayState(owner, completeFirst.replayId),
      "failed:workflow_retries_exhausted:30000:dead_lettered",
      "one terminal state, and the paid call is charged once, at its cost",
    );

    // A dead letter that gets the replay first, then the completion of the attempt it interrupted: one charge.
    const deadFirstLearning = await startedLearning(owner, learning);
    await lapse(owner, deadFirstLearning.replayId);
    await first.query("begin");
    await first.query("set local role provena_worker");
    const learningDead = await first.query<{ outcome: string }>(deadLetterSql, [
      deadFirstLearning.replayId,
    ]);
    assert.equal(learningDead.rows[0]?.outcome, "dead_lettered");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const lateCompletionPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const lateCompletion = second.query<{ outcome: string }>(
      completeLearningSql,
      [
        deadFirstLearning.replayId,
        deadFirstLearning.claimToken,
        deadFirstLearning.runId,
        validAnswer(await coveringExamples(owner, deadFirstLearning.replayId)),
        zeroCounts,
      ],
    );
    await blocked(owner, lateCompletionPid.rows[0]?.pid as number);
    await first.query("commit");
    assert.equal((await lateCompletion).rows[0]?.outcome, "replayed");
    await second.query("commit");
    assert.equal(
      await replayState(owner, deadFirstLearning.replayId),
      "failed:workflow_retries_exhausted:250000:dead_lettered",
      "one terminal state, and the interrupted call is charged one learning reserve and never settled again",
    );

    // A Member's learnings edit during the learning begin door, and then during the learning complete door,
    // is never blocked, and the running replay keeps the version it began from.
    const asked = await as<LearningRequested>(
      owner,
      "provena_release_operator",
      learningRequestSql,
      learningRequestValues(learning, randomUUID()),
    );
    assert.equal(asked.rows[0]?.outcome, "requested");
    const editedReplay = asked.rows[0]?.replayId as string;
    const editClaim = await as<{ token: string }>(
      owner,
      "provena_worker",
      "select claim_token as token from private.claim_autonomous_sourcing_judge_replay($1::uuid)",
      [editedReplay],
    );
    const editToken = editClaim.rows[0]?.token as string;
    await first.query("begin");
    await first.query("set local role provena_worker");
    const firstPid = await first.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const begun = await first.query<{ outcome: string }>(beginLearningSql, [
      editedReplay,
      editToken,
    ]);
    assert.equal(begun.rows[0]?.outcome, "admitted");
    const firstEdit = await completesWithin(
      memberEdit(
        second,
        learning,
        {
          lines: await currentLines(owner, learning.role),
          lock: 1,
          version: learning.baseVersion,
        },
        "A line a Member added while the learning step began",
      ),
      5_000,
    );
    assert.equal(
      (
        await owner.query<{ blockers: number }>(
          "select cardinality(pg_blocking_pids($1::integer))::integer as blockers",
          [firstPid.rows[0]?.pid],
        )
      ).rows[0]?.blockers,
      0,
      "nothing blocks the begin door's transaction",
    );
    await first.query("commit");
    const begunRun = await as<{ runId: string }>(
      owner,
      "provena_migrator",
      `select learning_current_ai_run_id as "runId" from app.autonomous_sourcing_judge_replays where id = $1::uuid`,
      [editedReplay],
    );
    await first.query("begin");
    await first.query("set local role provena_worker");
    const firstCompletePid = await first.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const completed = await first.query<{ outcome: string }>(
      completeLearningSql,
      [
        editedReplay,
        editToken,
        begunRun.rows[0]?.runId,
        validAnswer(await coveringExamples(owner, editedReplay)),
        zeroCounts,
      ],
    );
    assert.equal(completed.rows[0]?.outcome, "completed");
    const secondEdit = await completesWithin(
      memberEdit(
        second,
        learning,
        {
          lines: await currentLines(owner, learning.role),
          lock: 2,
          version: firstEdit.versionId,
        },
        "A line a Member added while the learning step completed",
      ),
      5_000,
    );
    assert.equal(
      (
        await owner.query<{ blockers: number }>(
          "select cardinality(pg_blocking_pids($1::integer))::integer as blockers",
          [firstCompletePid.rows[0]?.pid],
        )
      ).rows[0]?.blockers,
      0,
      "nothing blocks the complete door's transaction",
    );
    await first.query("commit");
    const kept = await as<{ state: string }>(
      owner,
      "provena_migrator",
      `select (learnings_version_id = $2::uuid)::text || ':' || learning_status || ':'
         || (learnings_json -> 0 ->> 'text') || ':' || (learnings_json -> 1 ->> 'text') || ':'
         || jsonb_array_length(learnings_json)::text as state
       from app.autonomous_sourcing_judge_replays where id = $1::uuid`,
      [editedReplay, learning.baseVersion],
    );
    assert.equal(
      kept.rows[0]?.state,
      `true:completed:${learning.humanLines[0]!.text}:${learning.humanLines[1]!.text}:2`,
      "the replay's learnings are the version it began from, not either edit",
    );
    const pointer = await as<{ state: string }>(
      owner,
      "provena_migrator",
      `select current_version_id::text || ':' || lock_version::text as state
       from app.autonomous_sourcing_learnings where role_id = $1::uuid`,
      [learning.role],
    );
    assert.equal(
      pointer.rows[0]?.state,
      `${secondEdit.versionId}:3`,
      "and the Role's pointer holds both Member edits, untouched by the replay",
    );
    await finalizeWith(owner, editedReplay, editToken);

    // PRO-794. The fit kind.
    const baselineFitReplays = await count(owner, replayCount);
    const baselineFitEvents = await count(owner, fitEventCount);

    // A fit dry run is a read only transaction and writes nothing.
    await first.query("begin read only");
    await first.query("set local role provena_release_operator");
    const fitDry = await first.query<FitRequested>(
      fitRequestSql,
      fitRequestValues(world, randomUUID(), 100, true),
    );
    await first.query("rollback");
    assert.equal(fitDry.rows[0]?.outcome, "estimated");
    assert.equal(fitDry.rows[0]?.selectedCount, 2);
    assert.equal(fitDry.rows[0]?.estimatedBatchCount, 2);
    assert.equal(fitDry.rows[0]?.estimatedMaxModelCalls, fitAcceptedCalls);
    assert.equal(await count(owner, replayCount), baselineFitReplays);
    assert.equal(await count(owner, fitEventCount), baselineFitEvents);

    // The same fit request, sent twice, meets on the idempotency record.
    const fitKey = randomUUID();
    await first.query("begin");
    await first.query("set local role provena_release_operator");
    const fitWinner = await first.query<FitRequested>(
      fitRequestSql,
      fitRequestValues(world, fitKey, 100, false),
    );
    assert.equal(fitWinner.rows[0]?.outcome, "requested");
    const fitReplayId = fitWinner.rows[0]?.replayId as string;
    await second.query("begin");
    await second.query("set local role provena_release_operator");
    const fitDuplicatePid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const fitDuplicate = second.query<FitRequested>(
      fitRequestSql,
      fitRequestValues(world, fitKey, 100, false),
    );
    await blocked(owner, fitDuplicatePid.rows[0]?.pid as number);
    await first.query("commit");
    const fitReplayed = await fitDuplicate;
    await second.query("commit");
    assert.equal(fitReplayed.rows[0]?.outcome, "replayed");
    assert.equal(fitReplayed.rows[0]?.replayId, fitReplayId);
    assert.equal(
      fitReplayed.rows[0]?.outboxEventId,
      fitWinner.rows[0]?.outboxEventId,
    );
    assert.equal(fitReplayed.rows[0]?.wasReplayed, true);
    assert.equal(await count(owner, replayCount), baselineFitReplays + 1);
    assert.equal(await count(owner, fitEventCount), baselineFitEvents + 1);
    await endFitReplay(owner, fitReplayId);

    // A fit request and a prompt request meet on the one active replay, whichever asks first.
    await first.query("begin");
    await first.query("set local role provena_release_operator");
    const fitAsk = await first.query<FitRequested>(
      fitRequestSql,
      fitRequestValues(world, randomUUID(), 100, false),
    );
    assert.equal(fitAsk.rows[0]?.outcome, "requested");
    await second.query("begin");
    await second.query("set local role provena_release_operator");
    const promptRacerPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const promptLoserKey = randomUUID();
    const promptLoser = second.query<Requested>(
      requestSql,
      requestValues(world, promptLoserKey, 20, false),
    );
    await blocked(owner, promptRacerPid.rows[0]?.pid as number);
    await first.query("commit");
    const promptRefused = await promptLoser;
    await second.query("commit");
    assert.equal(promptRefused.rows[0]?.outcome, "replay_active");
    assert.equal(await count(owner, activeCount), 1);
    await endFitReplay(owner, fitAsk.rows[0]?.replayId as string);

    await first.query("begin");
    await first.query("set local role provena_release_operator");
    const promptAsk = await first.query<Requested>(
      requestSql,
      requestValues(world, randomUUID(), 100, false),
    );
    assert.equal(promptAsk.rows[0]?.outcome, "requested");
    await second.query("begin");
    await second.query("set local role provena_release_operator");
    const fitRacerPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const fitLoserKey = randomUUID();
    const fitLoser = second.query<FitRequested>(
      fitRequestSql,
      fitRequestValues(world, fitLoserKey, 100, false),
    );
    await blocked(owner, fitRacerPid.rows[0]?.pid as number);
    await first.query("commit");
    const fitRefused = await fitLoser;
    await second.query("commit");
    assert.equal(fitRefused.rows[0]?.outcome, "replay_active");
    assert.equal(fitRefused.rows[0]?.replayId, null, "no replay for the loser");
    assert.equal(fitRefused.rows[0]?.outboxEventId, null, "and no event");
    assert.equal(
      fitRefused.rows[0]?.selectedCount,
      2,
      "the loser keeps the figures it worked out",
    );
    assert.equal(await count(owner, activeCount), 1);
    assert.equal(
      await count(owner, replayCount),
      baselineFitReplays + 3,
      "three replays from the four requests of the race",
    );
    assert.equal(await count(owner, fitEventCount), baselineFitEvents + 2);
    const fitRecorded = await as<{ state: string }>(
      owner,
      "provena_migrator",
      `select status || ':' || (response_json ->> 'outcome') as state from app.idempotency_records
       where scope = 'autonomous_sourcing.fit_judge_replay' and idempotency_key = $1`,
      [fitLoserKey],
    );
    assert.equal(fitRecorded.rows[0]?.state, "failed:replay_active");
    await endReplay(owner, promptAsk.rows[0]?.replayId as string);

    // Two fit claims meet on the replay's row.
    const fitClaimed = await as<FitRequested>(
      owner,
      "provena_release_operator",
      fitRequestSql,
      fitRequestValues(world, randomUUID(), 100, false),
    );
    const fitClaimTarget = fitClaimed.rows[0]?.replayId as string;
    await first.query("begin");
    await first.query("set local role provena_worker");
    const fitClaim = await first.query<{
      outcome: string;
      token: string | null;
    }>(fitClaimSql, [fitClaimTarget]);
    assert.equal(fitClaim.rows[0]?.outcome, "claimed");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const fitClaimerPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const fitContender = second.query<{ outcome: string }>(fitClaimSql, [
      fitClaimTarget,
    ]);
    await blocked(owner, fitClaimerPid.rows[0]?.pid as number);
    await first.query("commit");
    const fitBusy = await fitContender;
    await second.query("commit");
    assert.equal(fitBusy.rows[0]?.outcome, "busy");
    const fitHolder = await as<{ held: boolean }>(
      owner,
      "provena_migrator",
      `select job_row.claim_token = $2::uuid as held from app.autonomous_sourcing_judge_replays as replay_row
       join app.job_runs as job_row on job_row.id = replay_row.job_run_id where replay_row.id = $1::uuid`,
      [fitClaimTarget, fitClaim.rows[0]?.token],
    );
    assert.equal(
      fitHolder.rows[0]?.held,
      true,
      "the first claim holds the job",
    );
    await lapse(owner, fitClaimTarget);
    assert.equal(
      (
        await as<{ outcome: string }>(owner, "provena_worker", deadLetterSql, [
          fitClaimTarget,
        ])
      ).rows[0]?.outcome,
      "dead_lettered",
    );

    // A fit settle that gets the replay first, then the dead letter after the lease lapsed: one charge.
    const fitSettleFirst = await startedFitReplay(owner, world);
    await lapse(owner, fitSettleFirst.replayId);
    await first.query("begin");
    await first.query("set local role provena_worker");
    const fitSettled = await first.query<{ outcome: string }>(fitSettleSql, [
      fitSettleFirst.batchId,
      fitSettleFirst.batchToken,
      fitSettleFirst.runId,
      fitJudgedRow(fitSettleFirst.resultId),
    ]);
    assert.equal(fitSettled.rows[0]?.outcome, "settled");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const lateFitDeadLetterPid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const lateFitDeadLetter = second.query<{ outcome: string }>(deadLetterSql, [
      fitSettleFirst.replayId,
    ]);
    await blocked(owner, lateFitDeadLetterPid.rows[0]?.pid as number);
    await first.query("commit");
    assert.equal((await lateFitDeadLetter).rows[0]?.outcome, "dead_lettered");
    await second.query("commit");
    assert.equal(
      await replayState(owner, fitSettleFirst.replayId),
      "failed:workflow_retries_exhausted:40000:dead_lettered",
      "one terminal state, and the one call that was paid for is charged once",
    );

    // A dead letter that gets the replay first, then the settle of the call it interrupted: one charge.
    const fitDeadFirst = await startedFitReplay(owner, world);
    await lapse(owner, fitDeadFirst.replayId);
    await first.query("begin");
    await first.query("set local role provena_worker");
    const fitDead = await first.query<{ outcome: string }>(deadLetterSql, [
      fitDeadFirst.replayId,
    ]);
    assert.equal(fitDead.rows[0]?.outcome, "dead_lettered");
    await second.query("begin");
    await second.query("set local role provena_worker");
    const lateFitSettlePid = await second.query<{ pid: number }>(
      "select pg_backend_pid() as pid",
    );
    const lateFitSettle = second.query<{ outcome: string }>(fitSettleSql, [
      fitDeadFirst.batchId,
      fitDeadFirst.batchToken,
      fitDeadFirst.runId,
      fitJudgedRow(fitDeadFirst.resultId),
    ]);
    await blocked(owner, lateFitSettlePid.rows[0]?.pid as number);
    await first.query("commit");
    assert.equal((await lateFitSettle).rows[0]?.outcome, "stale");
    await second.query("commit");
    assert.equal(
      await replayState(owner, fitDeadFirst.replayId),
      "failed:workflow_retries_exhausted:200000:dead_lettered",
      "one terminal state, and the interrupted call is charged one reserve and never settled again",
    );
    assert.equal(
      await count(owner, activeCount),
      0,
      "every replay the lane made is ended",
    );
    console.log("Autonomous sourcing judge replay concurrency verified.");
  } finally {
    await Promise.allSettled([owner.end(), first.end(), second.end()]);
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error && error.message !== ""
        ? error.message
        : "Judge replay concurrency verification failed.",
    );
    process.exitCode = 1;
  });
}
