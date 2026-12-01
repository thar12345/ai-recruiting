import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client, type QueryResultRow } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

/**
 * Proves, with real sessions, how one-click review decisions meet each other and the publish door.
 * Every decision takes the person's row for no key update before it reads the result, so one of two
 * contenders waits for the other:
 * - two Members decide one card, an approval and an approval, then an approval and a rejection: the
 *   second waits, and after the first commits answers already_decided; one decision exists;
 * - one Member's request sent twice under one key: the second waits and returns the first outcome as
 *   a replay, and one decision exists;
 * - an undo of an approval and a publish of the same candidacy: when the undo holds the locks the
 *   publish waits and then leaves the candidate out of the Ready pool, and the candidacy is closed;
 *   when the publish holds them the undo waits and then answers candidate_published, and the
 *   candidacy is published. No half write remains in either order.
 * Every block is proven with pg_blocking_pids, never with a sleep.
 */

export function parseAutonomousSourcingReviewDecisionConcurrencyArguments(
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
    application_name: `provena_review_decision_${name}`,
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

type Role = "provena_migrator" | "provena_web";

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
  memberA: Member;
  memberB: Member;
  roleId: string;
  companyId: string;
  cycleId: string;
  searchId: string;
  targetId: string;
}>;
type Card = Readonly<{
  resultId: string;
  judgementId: string;
  personId: string;
}>;

async function createMember(owner: Client): Promise<Member> {
  const auth = randomUUID();
  const id = randomUUID();
  await owner.query("begin");
  await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
  await owner.query("set local role provena_migrator");
  await owner.query(
    "insert into app.members(id,auth_user_id,email,status) values($1::uuid,$2::uuid,$3,'active')",
    [id, auth, `review-decision-${id}@example.test`],
  );
  await owner.query("commit");
  return { auth, id };
}

const bandJson =
  '{"levelMax": "senior", "levelMin": "mid", "yearsMax": 10, "yearsMin": 3}';

/**
 * A Company with a Role in the role_personas mode (its weekly target at the maximum, so no day's
 * approvals can hold it), an approved Role Brain, a brief, a completed round, a target company with
 * its persona and search, and a reviewed campaign to publish into, all through the owner: the doors
 * under test take it from there.
 */
async function createWorld(owner: Client): Promise<World> {
  const memberA = await createMember(owner);
  const memberB = await createMember(owner);
  const companyId = randomUUID();
  const roleId = randomUUID();
  const companyBrain = randomUUID();
  const companyBrainVersion = randomUUID();
  const roleBrain = randomUUID();
  const roleBrainVersion = randomUUID();
  const briefId = randomUUID();
  const targetId = randomUUID();
  const personaVersionId = randomUUID();
  const searchId = randomUUID();
  const cycleId = randomUUID();
  const jobId = randomUUID();
  const campaignId = randomUUID();
  const campaignVersionId = randomUUID();
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic review decision company',$2,'UTC',$3::uuid)",
      [companyId, `review-decision-${companyId}`, memberA.id],
    );
    await owner.query(
      "insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)",
      [companyBrain, companyId],
    );
    await owner.query(
      `insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id)
       values($1::uuid,$2::uuid,1,'human_edit',1,'review-decision-lane','{}'::jsonb,$3::uuid)`,
      [companyBrainVersion, companyBrain, memberA.id],
    );
    await owner.query(
      "update app.company_brains set current_version_id=$1::uuid where id=$2::uuid",
      [companyBrainVersion, companyBrain],
    );
    await owner.query(
      `insert into app.roles(id,company_id,title,status,time_zone,activated_at,created_by_member_id,
         weekly_approval_target)
       values($1::uuid,$2::uuid,'Synthetic review decision role','active','UTC',pg_catalog.now(),$3::uuid,50)`,
      [roleId, companyId, memberA.id],
    );
    await owner.query(
      "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
      [roleBrain, roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,
         content_checksum,section_coverage_json,created_by_member_id,seniority_band_json)
       values($1::uuid,$2::uuid,1,'human_edit',1,'review-decision-lane','{}'::jsonb,$3::uuid,$4::jsonb)`,
      [roleBrainVersion, roleBrain, memberA.id, bandJson],
    );
    await owner.query(
      "update app.role_brains set current_version_id=$1::uuid, latest_approved_version_id=$1::uuid where id=$2::uuid",
      [roleBrainVersion, roleBrain],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_settings(role_id,enabled,enabled_changed_by_member_id,enabled_changed_at,persona_mode)
       values($1::uuid,true,$2::uuid,pg_catalog.now(),'per_company')`,
      [roleId, memberA.id],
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
          role: { companyId, id: roleId, title: "Synthetic role" },
          schemaVersion: 1,
          seniority: { band: JSON.parse(bandJson) as unknown, texts: [] },
          targetBackgrounds: [],
        }),
        `${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "")}`,
      ],
    );
    await owner.query(
      `insert into app.job_runs(id,job_type,workload_lane,subject_type,subject_id,status,attempt_number,
         idempotency_key,input_json,correlation_id,completed_at)
       values($1::uuid,'fixture-cycle-job','bulk','autonomous_sourcing_cycle',$2::uuid,'succeeded',1,$3,
         '{}'::jsonb,$4::uuid,pg_catalog.now())`,
      [jobId, cycleId, jobId, randomUUID()],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_cycles(id,role_id,cycle_number,status,trigger,policy_version_id,
         role_brain_version_id,job_run_id,completed_at,reject_sample_drawn_at,persona_mode,brief_id)
       select $1::uuid,$2::uuid,1,'completed','manual',
         (select policy_row.id from app.autonomous_sourcing_policy_versions as policy_row
           order by policy_row.version_number desc limit 1),
         $3::uuid,$4::uuid,pg_catalog.now(),pg_catalog.now(),'role_personas',$5::uuid`,
      [cycleId, roleId, roleBrainVersion, jobId, briefId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_target_companies(id,role_id,provider_company_id,name,domain,
         source_group,rank,status)
       values($1::uuid,$2::uuid,$3,'Synthetic target',$4,'recommended',90,'queued')`,
      [targetId, roleId, `rd-${targetId}`, `rd-${targetId}.example.test`],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_persona_versions(id,role_id,target_company_id,version_number,
         origin,schema_version,persona_json,rationale,created_by_member_id,role_brain_version_id)
       values($1::uuid,$2::uuid,$3::uuid,1,'human_edit',1,$4::jsonb,'Engineers at payment companies.',
         $5::uuid,$6::uuid)`,
      [
        personaVersionId,
        roleId,
        targetId,
        JSON.stringify({
          company: {
            providerCompanyId: `rd-${targetId}`,
            targetCompanyId: targetId,
          },
          education: null,
          employment: "current",
          experienceYears: { max: 12, min: 5 },
          locations: ["London"],
          minTenureMonths: 12,
          rationale: "Engineers at payment companies.",
          schemaVersion: 1,
          sourceGroup: "recommended",
          titles: ["Staff Engineer"],
        }),
        memberA.id,
        roleBrainVersion,
      ],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_searches(id,role_id,cycle_id,target_company_id,persona_version_id)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid)`,
      [searchId, roleId, cycleId, targetId, personaVersionId],
    );
    await owner.query(
      "insert into app.campaigns(id,company_id,role_id,created_by_member_id) values($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
      [campaignId, companyId, roleId, memberA.id],
    );
    await owner.query(
      `insert into app.campaign_versions(id,campaign_id,company_id,version_number,schema_version,
         created_by_member_id,origin,content_hash)
       values($1::uuid,$2::uuid,$3::uuid,1,1,$4::uuid,'cpl_edited',pg_catalog.repeat('a',64))`,
      [campaignVersionId, campaignId, companyId, memberA.id],
    );
    await owner.query(
      `insert into app.campaign_steps(campaign_version_id,position,day_offset,subject_template,body_template,
         template_variables_json)
       values($1::uuid,1,0,'Synthetic subject','<p>Synthetic copy.</p>','[]'),
         ($1::uuid,2,3,null,'<p>Synthetic copy.</p>','[]')`,
      [campaignVersionId],
    );
    await owner.query(
      `update app.campaigns set current_version_id=$1::uuid, client_reviewed_version_id=$1::uuid,
         client_reviewed_by_member_id=$2::uuid, client_reviewed_at=pg_catalog.now() where id=$3::uuid`,
      [campaignVersionId, memberA.id, campaignId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return { companyId, cycleId, memberA, memberB, roleId, searchId, targetId };
}

/** One judged result, queued, with the saved fit judgement a Member sees. */
async function createCard(owner: Client, world: World): Promise<Card> {
  const personId = randomUUID();
  const snapshotId = randomUUID();
  const resultId = randomUUID();
  const batchId = randomUUID();
  const judgementId = randomUUID();
  const mustHaves = JSON.stringify([
    {
      basis: "stated",
      inference: null,
      key: "must_have:1",
      modelReading: "met",
      quotes: ["Ran the payment ledger for six years"],
      reading: "met",
    },
    {
      basis: "stated",
      inference: null,
      key: "must_have:2",
      modelReading: "cant_tell",
      quotes: [],
      reading: "cant_tell",
    },
  ]);
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.people(id,full_name) values($1::uuid,$2)",
      [personId, `Synthetic Person ${personId}`],
    );
    await owner.query(
      `insert into app.person_profile_snapshots(id,person_id,profile_schema_version,full_name,profile_json,
         content_checksum,observed_at)
       values($1::uuid,$2::uuid,5,'Synthetic Person',$3::jsonb,$4,pg_catalog.now())`,
      [
        snapshotId,
        personId,
        JSON.stringify({
          profileText: "Ran the payment ledger for six years.",
          schemaVersion: 5,
        }),
        `checksum-${snapshotId}`,
      ],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_results(id,role_id,person_id,profile_snapshot_id,first_cycle_id,
         search_id,target_company_id,status)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,'awaiting_judgement')`,
      [
        resultId,
        world.roleId,
        personId,
        snapshotId,
        world.cycleId,
        world.searchId,
        world.targetId,
      ],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_judgement_batches(id,role_id,cycle_id,batch_index,result_ids,
         status,attempt_count,settled_at)
       select $1::uuid,$2::uuid,$3::uuid,coalesce(max(batch_row.batch_index),-1)+1,array[$4::uuid],
         'persisted',1,pg_catalog.now()
       from app.autonomous_sourcing_judgement_batches as batch_row where batch_row.cycle_id=$3::uuid`,
      [batchId, world.roleId, world.cycleId, resultId],
    );
    await owner.query(
      `insert into app.autonomous_sourcing_judgements(id,role_id,result_id,cycle_id,batch_id,attempt,status,
         verdict,model_verdict,must_have_readings_json,anti_patterns_json,reason,prompt_version_id,
         role_brain_version_id,profile_snapshot_id,projection_version,seniority_fit,fit_schema_version,
         brief_id,fit_must_haves_json,fit_nice_to_haves_json,fit_anti_patterns_json,still_to_check,
         confidence,fit_rank,fit_turns,fit_repair_json)
       select $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,1,'judged','maybe','maybe','[]'::jsonb,
         '[]'::jsonb,'The profile shows payment systems work.','ad000000-0000-4000-8000-000000000001',
         cycle_row.role_brain_version_id,$6::uuid,2,'within',1,cycle_row.brief_id,$7::jsonb,'[]'::jsonb,
         '[]'::jsonb,'Confirm the notice period.','high',0,1,null
       from app.autonomous_sourcing_cycles as cycle_row where cycle_row.id=$4::uuid`,
      [
        judgementId,
        world.roleId,
        resultId,
        world.cycleId,
        batchId,
        snapshotId,
        mustHaves,
      ],
    );
    await owner.query(
      "update app.autonomous_sourcing_results set status='queued' where id=$1::uuid",
      [resultId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return { judgementId, personId, resultId };
}

const decideSql = `select outcome, decision_id::text as "decisionId", candidacy_id::text as "candidacyId",
    was_replayed as "wasReplayed"
  from private.decide_autonomous_sourcing_result(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6::uuid, null, 'fit', $7::text[], null, 4200,
    $8::uuid, $9::uuid)`;
const undoSql = `select outcome, undo_decision_id::text as "undoDecisionId", was_replayed as "wasReplayed"
  from private.undo_autonomous_sourcing_review_decision(
    $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid)`;
const publishSql = `select outcome, published_count as "published",
    excluded_json -> 'excluded' -> 0 ->> 'reason' as "reason"
  from private.publish_campaign_members($1::uuid, $2::uuid, $3::uuid, $4::uuid[], $5, $6::uuid)`;

type Decided = Readonly<{
  outcome: string;
  decisionId: string | null;
  candidacyId: string | null;
  wasReplayed: boolean;
}>;
type Undone = Readonly<{
  outcome: string;
  undoDecisionId: string | null;
  wasReplayed: boolean;
}>;
type Published = Readonly<{
  outcome: string;
  published: number;
  reason: string | null;
}>;

function decideValues(
  world: World,
  member: Member,
  card: Card,
  decision: "approved" | "rejected",
  key: string = randomUUID(),
) {
  return [
    member.id,
    member.auth,
    world.roleId,
    card.resultId,
    decision,
    card.judgementId,
    decision === "rejected" ? ["location"] : [],
    key,
    randomUUID(),
  ];
}

function undoValues(
  world: World,
  member: Member,
  decisionId: string,
  key: string = randomUUID(),
) {
  return [member.id, member.auth, world.roleId, decisionId, key, randomUUID()];
}

function publishValues(world: World, member: Member, candidacyId: string) {
  return [
    member.id,
    member.auth,
    world.roleId,
    [candidacyId],
    `review-decision-${randomUUID()}`,
    randomUUID(),
  ];
}

async function chain(owner: Client, card: Card): Promise<readonly string[]> {
  const rows = await owner.query<{ decision: string }>(
    `with recursive chain_row as (
       select decision_row.id, decision_row.decision, 1 as position
       from app.autonomous_sourcing_review_decisions as decision_row
       where decision_row.result_id=$1::uuid and decision_row.supersedes_decision_id is null
       union all
       select next_row.id, next_row.decision, chain_row.position+1
       from chain_row join app.autonomous_sourcing_review_decisions as next_row
         on next_row.supersedes_decision_id=chain_row.id)
     select decision from chain_row order by position`,
    [card.resultId],
  );
  return rows.rows.map((row) => row.decision);
}

async function candidacyState(owner: Client, card: Card) {
  const rows = await owner.query<{ state: string; memberships: string }>(
    `select candidacy_row.current_pipeline_state::text as state,
       (select count(*) from app.campaign_memberships as membership_row
         where membership_row.candidacy_id=candidacy_row.id)::text as memberships
     from app.candidacies as candidacy_row where candidacy_row.person_id=$1::uuid`,
    [card.personId],
  );
  return rows.rows;
}

async function resultStatus(owner: Client, card: Card): Promise<string> {
  const rows = await owner.query<{ status: string }>(
    "select status from app.autonomous_sourcing_results where id=$1::uuid",
    [card.resultId],
  );
  return rows.rows[0]?.status ?? "missing";
}

/** Member A holds the first decision open; Member B decides the same card and waits. */
async function twoMembersOneCard(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  for (const decision of ["approved", "rejected"] as const) {
    const card = await createCard(owner, world);
    const held = await holdAs<Decided>(
      first,
      "provena_web",
      decideSql,
      decideValues(world, world.memberA, card, "approved"),
    );
    assert.equal(held.rows[0]?.outcome, "approved");
    const contender = await startBlocked<Decided>(
      owner,
      second,
      "provena_web",
      decideSql,
      decideValues(world, world.memberB, card, decision),
    ).catch(async (error: unknown) => {
      await first.query("rollback");
      throw error;
    });
    await first.query("commit");
    const answer = await contender.pending;
    await second.query("commit");
    assert.equal(answer.rows[0]?.outcome, "already_decided");
    assert.equal(answer.rows[0]?.decisionId, held.rows[0]?.decisionId);
    assert.equal(answer.rows[0]?.candidacyId, null);
    assert.equal(answer.rows[0]?.wasReplayed, false);
    assert.deepEqual(await chain(owner, card), ["approved"]);
    assert.deepEqual(await candidacyState(owner, card), [
      { memberships: "0", state: "cpl_approved" },
    ]);
    assert.equal(await resultStatus(owner, card), "approved");
  }
}

/** A request sent twice under one key: the second waits and returns the first outcome. */
async function sameKeyTwice(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const card = await createCard(owner, world);
  const key = randomUUID();
  const values = decideValues(world, world.memberA, card, "approved", key);
  const held = await holdAs<Decided>(first, "provena_web", decideSql, values);
  assert.equal(held.rows[0]?.outcome, "approved");
  const contender = await startBlocked<Decided>(
    owner,
    second,
    "provena_web",
    decideSql,
    values,
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const answer = await contender.pending;
  await second.query("commit");
  assert.equal(answer.rows[0]?.outcome, "approved");
  assert.equal(answer.rows[0]?.decisionId, held.rows[0]?.decisionId);
  assert.equal(answer.rows[0]?.candidacyId, held.rows[0]?.candidacyId);
  assert.equal(answer.rows[0]?.wasReplayed, true);
  assert.deepEqual(await chain(owner, card), ["approved"]);
}

/** The undo holds the locks; the publish of the same candidacy waits and leaves it out of the pool. */
async function undoBeforePublish(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const card = await createCard(owner, world);
  const approved = await as<Decided>(
    owner,
    "provena_web",
    decideSql,
    decideValues(world, world.memberA, card, "approved"),
  );
  assert.equal(approved.rows[0]?.outcome, "approved");
  const decisionId = approved.rows[0]?.decisionId;
  const candidacyId = approved.rows[0]?.candidacyId;
  assert.ok(decisionId && candidacyId);
  const held = await holdAs<Undone>(
    first,
    "provena_web",
    undoSql,
    undoValues(world, world.memberA, decisionId),
  );
  assert.equal(held.rows[0]?.outcome, "undone");
  const contender = await startBlocked<Published>(
    owner,
    second,
    "provena_web",
    publishSql,
    publishValues(world, world.memberA, candidacyId),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const answer = await contender.pending;
  await second.query("commit");
  assert.equal(answer.rows[0]?.outcome, "nothing_published");
  assert.equal(answer.rows[0]?.published, 0);
  assert.equal(answer.rows[0]?.reason, "not_in_ready_pool");
  assert.deepEqual(await chain(owner, card), ["approved", "approval_undone"]);
  assert.deepEqual(await candidacyState(owner, card), [
    { memberships: "0", state: "cpl_rejected" },
  ]);
  assert.equal(await resultStatus(owner, card), "queued");
}

/** The publish holds the locks; the undo waits and answers that the candidate was published. */
async function publishBeforeUndo(
  owner: Client,
  first: Client,
  second: Client,
  world: World,
) {
  const card = await createCard(owner, world);
  const approved = await as<Decided>(
    owner,
    "provena_web",
    decideSql,
    decideValues(world, world.memberA, card, "approved"),
  );
  assert.equal(approved.rows[0]?.outcome, "approved");
  const decisionId = approved.rows[0]?.decisionId;
  const candidacyId = approved.rows[0]?.candidacyId;
  assert.ok(decisionId && candidacyId);
  const held = await holdAs<Published>(
    first,
    "provena_web",
    publishSql,
    publishValues(world, world.memberA, candidacyId),
  );
  assert.equal(held.rows[0]?.outcome, "published");
  assert.equal(held.rows[0]?.published, 1);
  const contender = await startBlocked<Undone>(
    owner,
    second,
    "provena_web",
    undoSql,
    undoValues(world, world.memberA, decisionId),
  ).catch(async (error: unknown) => {
    await first.query("rollback");
    throw error;
  });
  await first.query("commit");
  const answer = await contender.pending;
  await second.query("commit");
  assert.equal(answer.rows[0]?.outcome, "candidate_published");
  assert.equal(answer.rows[0]?.undoDecisionId, null);
  assert.deepEqual(await chain(owner, card), ["approved"]);
  assert.deepEqual(await candidacyState(owner, card), [
    { memberships: "1", state: "published" },
  ]);
  assert.equal(await resultStatus(owner, card), "approved");
}

async function main() {
  if (
    !parseAutonomousSourcingReviewDecisionConcurrencyArguments(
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
    const world = await createWorld(owner);
    await twoMembersOneCard(owner, first, second, world);
    await sameKeyTwice(owner, first, second, world);
    await undoBeforePublish(owner, first, second, world);
    await publishBeforeUndo(owner, first, second, world);
    console.log("Autonomous sourcing review decision concurrency passed.");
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
    console.error("Autonomous sourcing review decision concurrency failed.");
    process.exitCode = 1;
  });
}
