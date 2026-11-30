import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseContextBrainBuildConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

type Outcome = Readonly<Record<string, unknown>> & { outcome: string };
type Runtime = "provena_web" | "provena_worker" | "provena_migrator";
type Call = Readonly<{
  runtime: Runtime;
  sql: string;
  args: readonly unknown[];
}>;
type NewClient = (name: string) => Client;
export type ContextBrainBuildFixture = Readonly<{
  companyId: string;
  memberId: string;
  authUserId: string;
}>;
type CreateFixture = (
  owner: Client,
  companyId?: string,
) => Promise<ContextBrainBuildFixture>;

function localClient(name: string): Client {
  return new Client({
    application_name: `provena_context_brain_build_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}

const triggerSql =
  "select private.queue_context_brain_build_for_trigger($1::uuid,null,$2::text,$3::uuid,$4::uuid,$5::uuid)::jsonb as value";
const roleTriggerSql =
  "select private.queue_context_brain_build_for_trigger($1::uuid,$6::uuid,$2::text,$3::uuid,$4::uuid,$5::uuid)::jsonb as value";
const claimSql =
  "select private.claim_context_brain_build($1::uuid,$2::text)::jsonb as value";
const beginSql =
  "select private.begin_context_brain_composition($1::uuid,$2::text)::jsonb as value";
const settleSql =
  "select private.settle_context_brain_build($1::uuid,$2::text,$3::jsonb,'composed',null,null,$4::jsonb,$5::jsonb,$6::jsonb,$7::uuid)::jsonb as value";
const sweepSql =
  "select private.queue_due_context_brain_builds($1::integer,$2::uuid)::jsonb as value";
const publishSql =
  "select private.publish_context_brain_version($1::uuid,null,$2::bigint,null,$3::uuid,null,$4::jsonb,$5::jsonb,$6::uuid)::jsonb as value";
const withdrawSql =
  "select private.withdraw_context_brain_versions($1::uuid[])::jsonb as value";

/**
 * Why a case failed, as a name and numbers only: never a statement, an id or a fact. A SQLSTATE, a
 * contender that did not block or failed, or the outcome codes and counts of an assertion.
 */
class LaneError extends Error {
  constructor(readonly reason: string) {
    super("Context brain build lane failed.");
  }
}

function sqlstateOf(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? (error as { code?: unknown }).code
      : undefined;
  return typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code)
    ? code
    : "none";
}

function plain(value: unknown): string {
  if (value === null || typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (typeof value === "string")
    return /^[a-z_]{1,40}$/u.test(value) ? value : "text";
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.map(([key, entry]) => `${key}=${plain(entry)}`).join(",");
  }
  return "other";
}

export function contextBrainBuildLaneReason(error: unknown): string {
  if (error instanceof LaneError) return error.reason;
  if (error instanceof assert.AssertionError)
    return `assertion:got(${plain(error.actual)}):want(${plain(error.expected)})`;
  return `error:${sqlstateOf(error)}:${error instanceof Error ? error.name : typeof error}`;
}

/** Runs one case and names it when it fails. */
async function lane(name: string, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    throw new LaneError(
      `case=${name} reason=${contextBrainBuildLaneReason(error)}`,
    );
  }
}

async function blocked(owner: Client, pid: number) {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const state = await owner.query<{ blocked: boolean }>(
      "select cardinality(pg_blocking_pids($1::integer))>0 as blocked",
      [pid],
    );
    if (state.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new LaneError("contender_not_blocked");
}

async function backendPid(connection: Client): Promise<number> {
  const pid = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  assert.ok(pid.rows[0]);
  return pid.rows[0].pid;
}

async function run(connection: Client, call: Call): Promise<Outcome> {
  const result = await connection.query<{ value: Outcome }>(call.sql, [
    ...call.args,
  ]);
  const value = result.rows[0]?.value;
  assert.ok(value);
  return value;
}

/**
 * The first session runs its call and holds its transaction open. The second
 * runs its own call and is proven blocked before the first commits, then sees
 * what the first committed. Neither may fail, so a deadlock (40P01) fails the
 * lane.
 */
async function race(
  owner: Client,
  first: Client,
  second: Client,
  firstCall: Call,
  secondCall: Call,
): Promise<Readonly<{ winner: Outcome; loser: Outcome }>> {
  const secondPid = await backendPid(second);
  await first.query("begin");
  await first.query(`set local role ${firstCall.runtime}`);
  const winner = await run(first, firstCall);
  await second.query("begin");
  await second.query(`set local role ${secondCall.runtime}`);
  const waiting = run(second, secondCall).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  try {
    await blocked(owner, secondPid);
    await first.query("commit");
  } catch (error) {
    await first.query("rollback");
    await waiting;
    await second.query("rollback").catch(() => undefined);
    throw error;
  }
  const lost = await waiting;
  if ("error" in lost) {
    await second.query("rollback").catch(() => undefined);
    throw new LaneError(`contender_failed:${sqlstateOf(lost.error)}`);
  }
  await second.query("commit");
  return { winner, loser: lost.value };
}

async function asRuntime(connection: Client, call: Call): Promise<Outcome> {
  await connection.query("begin");
  try {
    await connection.query(`set local role ${call.runtime}`);
    const value = await run(connection, call);
    await connection.query("commit");
    return value;
  } catch (error) {
    await connection.query("rollback");
    throw error;
  }
}

async function asOwner(owner: Client, query: string, args: readonly unknown[]) {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query(query, [...args]);
    await owner.query("commit");
    return result.rows;
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
}

const sections = [
  "what_they_do",
  "customers_and_business_model",
  "competitors",
  "technology_and_engineering",
  "stage_and_funding",
  "growth_and_momentum",
  "founders_and_team",
  "selling_points",
] as const;

const researchUrl = (company: string) =>
  `https://example.com/research/${company}`;

/**
 * One active Company with research the build can read, written as the owner
 * role: the lane proves the doors' locks, not the research or extraction
 * flows. The research is one item with a source, so a build has something to
 * compose from and cite.
 */
export async function createLocalContextBrainBuildFixture(
  owner: Client,
  companyId: string = randomUUID(),
): Promise<ContextBrainBuildFixture> {
  const auth = randomUUID();
  const member = randomUUID();
  const company = companyId;
  const brain = randomUUID();
  const version = randomUUID();
  const item = randomUUID();
  await owner.query(
    "grant provena_web, provena_worker to postgres with inherit false, set true",
  );
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users(id) values($1::uuid)", [auth]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Build Owner','active')",
      [member, auth, `build-owner-${member}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,$2,$3,'UTC',$4::uuid)",
      [company, `Build Race ${company}`, `build-race-${company}`, member],
    );
    await owner.query(
      "insert into app.company_brains(id,company_id) values($1::uuid,$2::uuid)",
      [brain, company],
    );
    await owner.query(
      `insert into app.company_brain_versions(id,company_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id)
       values($1::uuid,$2::uuid,1,'human_edit',3,repeat('a',64),
         (select pg_catalog.jsonb_object_agg(section, pg_catalog.jsonb_build_object('coverage',
            case when section = 'what_they_do' then 'supported' else 'unknown' end,
            'provenance','cpl_edited','researched_at',null,'human_edit_reason','Checked source details'))
          from pg_catalog.unnest(array['what_they_do','customers_and_business_model','competitor','technology_and_engineering','stage_and_funding','growth_and_momentum','founders_and_team','selling_point','talent_source']) as section),
         $3::uuid)`,
      [version, brain, member],
    );
    await owner.query(
      "insert into app.company_brain_items(id,company_brain_version_id,section,display_text,ordinal,stable_key,origin_kind) values($1::uuid,$2::uuid,'what_they_do','Synthetic research line.',0,'what_they_do:1','web_researched')",
      [item, version],
    );
    await owner.query(
      "insert into app.company_brain_sources(company_brain_version_id,company_brain_item_id,url,title,publisher,retrieved_at,content_checksum) values($1::uuid,$2::uuid,$3,'Synthetic research','example.com',pg_catalog.now(),repeat('c',64))",
      [version, item, researchUrl(company)],
    );
    await owner.query(
      "update app.company_brains set current_version_id=$1::uuid, lock_version=1 where id=$2::uuid",
      [version, brain],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  return { companyId: company, memberId: member, authUserId: auth };
}

/**
 * An id that sorts before every random one. The sweep walks every active Company that has research
 * or a fact, in id order, up to its limit, so on a database other lanes have used the Company a sweep
 * case is about must come first to be reached and to be the one the two sweeps meet at.
 */
function lowestCompanyId(): string {
  return `00000000-0000-4000-8000-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
}

/**
 * A build request an extraction would have written, so the trigger door finds its event. With a
 * Role it is the request of that Role's Brain.
 */
async function buildEvent(
  owner: Client,
  fixture: ContextBrainBuildFixture,
  roleId: string | null = null,
): Promise<Readonly<{ eventId: string; recordId: string }>> {
  const eventId = randomUUID();
  const recordId = randomUUID();
  await asOwner(
    owner,
    `insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
     values($1::uuid,'context_item_extraction',$2::uuid,'provena/context-brain.build.requested.v1',
       pg_catalog.jsonb_build_object('schemaVersion',1,'correlationId',$4::uuid,'causationId',null,'outboxEventId',$1::uuid,
         'companyId',$3::uuid,'roleId',$6::uuid,'candidacyId',null,'recordId',$2::uuid),
       1,$5,$4::uuid)`,
    [
      eventId,
      recordId,
      fixture.companyId,
      randomUUID(),
      `build-race:${eventId}`,
      roleId,
    ],
  );
  return { eventId, recordId };
}

function roleTrigger(
  fixture: ContextBrainBuildFixture,
  event: Readonly<{ eventId: string; recordId: string }>,
  roleId: string,
): Call {
  return {
    runtime: "provena_worker",
    sql: roleTriggerSql,
    args: [
      fixture.companyId,
      "extraction_finished",
      event.recordId,
      event.eventId,
      randomUUID(),
      roleId,
    ],
  };
}

/**
 * An active Role of the Company with one extracted Role fact, written the way the extraction
 * function writes it: through the extraction doors, a step each. The fact makes the Role a
 * candidate of the sweep.
 */
async function createRoleWithFact(
  owner: Client,
  connection: Client,
  fixture: ContextBrainBuildFixture,
): Promise<string> {
  const role = randomUUID();
  const item = randomUUID();
  const event = randomUUID();
  const correlation = randomUUID();
  const text = `The race role ${role} owns the platform reliability programme.`;
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1::uuid,$2::uuid,'Race Role','active','UTC',$3::uuid)",
      [role, fixture.companyId, fixture.memberId],
    );
    await owner.query(
      `insert into app.context_items(id,company_id,role_id,added_by_member_id,provenance,kind,source_group,origin_label,title,part_count,
         content,content_sha256,byte_length,segment_count,status,received_at,receiving_expires_at,completed_at,correlation_id)
       values($1::uuid,$2::uuid,$3::uuid,$4::uuid,'member','job_description','role_intake','Role intake','Race role item',1,
         $5,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to($5,'UTF8')),'hex'),pg_catalog.octet_length($5),1,'complete',
         pg_catalog.now(),pg_catalog.now() + interval '24 hours',pg_catalog.now(),$6::uuid)`,
      [item, fixture.companyId, role, fixture.memberId, text, correlation],
    );
    await owner.query(
      "insert into app.context_item_segments(item_id,position,text) values($1::uuid,1,$2)",
      [item, text],
    );
    await owner.query(
      `insert into app.outbox_events(id,aggregate_type,aggregate_id,event_type,payload_json,payload_schema_version,idempotency_key,correlation_id)
       values($1::uuid,'context_item',$2::uuid,'provena/context-item.extraction.requested.v1',
         pg_catalog.jsonb_build_object('schemaVersion',1,'correlationId',$4::uuid,'causationId',null,'outboxEventId',$1::uuid,
           'companyId',$3::uuid,'roleId',$5::uuid,'candidacyId',null,'recordId',$2::uuid),
         1,$6,$4::uuid)`,
      [
        event,
        item,
        fixture.companyId,
        correlation,
        role,
        `context-item.extraction.requested.v1:${item}`,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback");
    throw error;
  }
  const started = await asRuntime(connection, {
    runtime: "provena_worker",
    sql: "select private.start_context_item_extraction($1::uuid,$2::uuid,'race-extract',$3::uuid)::jsonb as value",
    args: [item, event, correlation],
  });
  const extractionId = String(started.extractionId);
  const begun = await asRuntime(connection, {
    runtime: "provena_worker",
    sql: "select private.begin_context_extraction_window($1::uuid,'race-extract',1)::jsonb as value",
    args: [extractionId],
  });
  const fact = {
    scope: "role",
    roleId: role,
    sectionKey: "must_have",
    subject: "organisation",
    statement: "The role owns the platform reliability programme.",
    quotes: [
      {
        quote: `owns the platform reliability programme`,
        segmentPosition: 1,
      },
    ],
  };
  await asRuntime(connection, {
    runtime: "provena_worker",
    sql: "select private.record_context_extraction_window($1::uuid,'race-extract',1,$2::uuid,'succeeded',null,null,$3::jsonb,$4::jsonb,100,50,'reported','resp_race',1000,'calculated')::jsonb as value",
    args: [
      extractionId,
      String(begun.aiRunId),
      JSON.stringify([fact]),
      JSON.stringify({
        returned: 1,
        unquoted: 0,
        scope: 0,
        refused: 0,
        privateIndividual: 0,
        duplicate: 0,
      }),
    ],
  });
  const completed = await asRuntime(connection, {
    runtime: "provena_worker",
    sql: "select private.complete_context_item_extraction($1::uuid,'race-extract',$2::uuid)::jsonb as value",
    args: [extractionId, correlation],
  });
  assert.equal(completed.outcome, "extracted");
  return role;
}

const roleBuildStateSql = `select
  (select count(*)::integer from app.context_brain_builds where role_id = $1) as total,
  (select count(*)::integer from app.context_brain_builds where role_id = $1 and status = 'queued') as queued,
  (select coalesce(sum(request_count), 0)::integer from app.context_brain_builds where role_id = $1) as "requestCount",
  (select count(*)::integer from app.context_brains where role_id = $1) as brains`;

async function roleBuildState(
  owner: Client,
  roleId: string,
): Promise<
  Readonly<{
    total: number;
    queued: number;
    requestCount: number;
    brains: number;
  }>
> {
  const rows = await asOwner(owner, roleBuildStateSql, [roleId]);
  assert.equal(rows.length, 1);
  return rows[0] as Readonly<{
    total: number;
    queued: number;
    requestCount: number;
    brains: number;
  }>;
}

function trigger(
  fixture: ContextBrainBuildFixture,
  event: Readonly<{ eventId: string; recordId: string }>,
): Call {
  return {
    runtime: "provena_worker",
    sql: triggerSql,
    args: [
      fixture.companyId,
      "extraction_finished",
      event.recordId,
      event.eventId,
      randomUUID(),
    ],
  };
}

type BuildState = Readonly<{
  total: number;
  queued: number;
  composing: number;
  published: number;
  superseded: number;
  requestCount: number;
  versions: number;
}>;

const buildStateSql = `select
  (select count(*)::integer from app.context_brain_builds where company_id = $1) as total,
  (select count(*)::integer from app.context_brain_builds where company_id = $1 and status = 'queued') as queued,
  (select count(*)::integer from app.context_brain_builds where company_id = $1 and status = 'composing') as composing,
  (select count(*)::integer from app.context_brain_builds where company_id = $1 and status = 'published') as published,
  (select count(*)::integer from app.context_brain_builds where company_id = $1 and status = 'superseded') as superseded,
  (select coalesce(sum(request_count), 0)::integer from app.context_brain_builds where company_id = $1) as "requestCount",
  (select count(*)::integer from app.context_brain_versions where company_id = $1) as versions`;

async function buildState(
  owner: Client,
  fixture: ContextBrainBuildFixture,
): Promise<BuildState> {
  const rows = await asOwner(owner, buildStateSql, [fixture.companyId]);
  assert.equal(rows.length, 1);
  return rows[0] as BuildState;
}

/** A queued build claimed and begun by one run, with its call open and the payload that settles it. */
async function composingBuild(
  owner: Client,
  connection: Client,
  fixture: ContextBrainBuildFixture,
): Promise<
  Readonly<{
    buildId: string;
    run: string;
    settle: Call;
  }>
> {
  const queued = await asRuntime(
    connection,
    trigger(fixture, await buildEvent(owner, fixture)),
  );
  assert.equal(queued.outcome, "queued");
  const buildId = String(queued.buildId);
  const run = `race-run-${randomUUID()}`;
  const claimed = await asRuntime(connection, {
    runtime: "provena_worker",
    sql: claimSql,
    args: [buildId, run],
  });
  assert.equal(claimed.outcome, "claimed");
  const begun = await asRuntime(connection, {
    runtime: "provena_worker",
    sql: beginSql,
    args: [buildId, run],
  });
  assert.equal(begun.outcome, "begun");
  const runs = (begun.runs as readonly { aiRunId: string }[]).map((entry) => ({
    aiRunId: entry.aiRunId,
    costCalculationStatus: "calculated",
    costMicroUsd: 1000,
    errorCode: null,
    inputTokenCount: 100,
    outcome: "succeeded",
    outputTokenCount: 50,
    providerResponseId: "resp_race",
    usageMeasurementStatus: "reported",
  }));
  const counts = { conflicts: 0, dropped: 0, kept: 1, proposed: 1, refused: 0 };
  const items = [
    {
      sectionKey: "what_they_do",
      position: 1,
      // Digits are spelled as letters: a run of digits in a random id can read as a phone number, which
      // the store refuses.
      text: `Synthetic composed line ${buildId.replace(/\d/gu, (digit) => "ghijklmnop"[Number(digit)]!)}.`,
      origin: "composed",
      stableKey: buildId.replaceAll("-", ""),
      pinned: false,
      evidence: [
        {
          position: 1,
          kind: "web_source",
          contextItemId: null,
          segmentPosition: null,
          quote: null,
          webUrl: researchUrl(fixture.companyId),
          webTitle: "Synthetic research",
          webPublisher: "example.com",
          memberId: null,
        },
      ],
    },
  ];
  return {
    buildId,
    run,
    settle: {
      runtime: "provena_worker",
      sql: settleSql,
      args: [
        buildId,
        run,
        JSON.stringify(runs),
        JSON.stringify(counts),
        JSON.stringify(
          sections.map((sectionKey) => ({
            sectionKey,
            coverage: sectionKey === "what_they_do" ? "covered" : "not_covered",
          })),
        ),
        JSON.stringify(items),
        randomUUID(),
      ],
    },
  };
}

/**
 * A publication through the Brain store's own door, as a build's settlement would make it, with a
 * line of its own text so two publications never share a checksum.
 */
function publish(
  fixture: ContextBrainBuildFixture,
  expectedLockVersion: number,
  text: string,
): Call {
  return {
    runtime: "provena_worker",
    sql: publishSql,
    args: [
      fixture.companyId,
      expectedLockVersion,
      randomUUID(),
      JSON.stringify(
        sections.map((sectionKey) => ({
          sectionKey,
          coverage: sectionKey === "what_they_do" ? "covered" : "not_covered",
        })),
      ),
      JSON.stringify([
        {
          sectionKey: "what_they_do",
          position: 1,
          text,
          origin: "composed",
          stableKey: randomUUID().replaceAll("-", ""),
          pinned: false,
          evidence: [
            {
              position: 1,
              kind: "web_source",
              contextItemId: null,
              segmentPosition: null,
              quote: null,
              webUrl: researchUrl(fixture.companyId),
              webTitle: "Synthetic research",
              webPublisher: "example.com",
              memberId: null,
            },
          ],
        },
      ]),
      randomUUID(),
    ],
  };
}

/** The Context Brain of the Company, which the trigger door creates with no version, and its live state. */
async function brainOf(
  owner: Client,
  connection: Client,
  fixture: ContextBrainBuildFixture,
): Promise<void> {
  const queued = await asRuntime(
    connection,
    trigger(fixture, await buildEvent(owner, fixture)),
  );
  assert.equal(queued.outcome, "queued");
}

type BrainState = Readonly<{
  versions: number;
  withdrawn: number;
  current: number | null;
  lockVersion: number;
}>;

async function brainState(
  owner: Client,
  fixture: ContextBrainBuildFixture,
): Promise<BrainState> {
  const rows = await asOwner(
    owner,
    `select (select count(*)::integer from app.context_brain_versions where company_id = $1) as versions,
       (select count(*)::integer from app.context_brain_versions where company_id = $1 and withdrawn_at is not null) as withdrawn,
       (select version_row.version_number from app.context_brains as brain_row
          join app.context_brain_versions as version_row on version_row.id = brain_row.current_version_id
          where brain_row.company_id = $1 and brain_row.role_id is null) as current,
       (select lock_version::integer from app.context_brains where company_id = $1 and role_id is null) as "lockVersion"`,
    [fixture.companyId],
  );
  assert.equal(rows.length, 1);
  return rows[0] as BrainState;
}

/**
 * Case 1: eight triggers for one Company arrive together; the Brain lock lets
 * one build be queued and the other seven join it. Case 2: two runs claim one
 * queued build; one claims and the other is told to wait. Case 3: a trigger and
 * the settlement of the composing build race for the Brain, in each order; a
 * deadlock fails the lane, there are never two queued builds, and the version
 * is published once. Case 4: two sweeps reach a Company that is due together;
 * one build is queued for it. Case 5: two first publications of one Brain race for
 * its lock; one publishes and the other is told the Brain moved. Case 6: a
 * publication and the withdrawal of the live version race, in each order; the
 * withdrawal moves the pointer only when it comes first, and a publication that
 * read the Brain before it is stale.
 * Case 7: eight triggers for one Role arrive
 * together; one Role build is queued and seven join it. Case 8: a Company
 * trigger and a Role trigger of one Company run together; each Brain gets its
 * own queued build and neither waits for the other. Case 9: a sweep reaches a
 * Role whose first build another session is queueing; it waits for the Brain
 * and queues nothing for the Role a second time.
 */
export async function verifyContextBrainBuildRaces(
  newClient: NewClient,
  createFixture: CreateFixture,
): Promise<void> {
  const owner = newClient("owner");
  const first = newClient("first");
  const second = newClient("second");
  const contenders = Array.from({ length: 8 }, (_, index) =>
    newClient(`contender_${index}`),
  );
  try {
    await Promise.all([
      owner.connect(),
      first.connect(),
      second.connect(),
      ...contenders.map((contender) => contender.connect()),
    ]);

    // Eight triggers at once for one Company.
    await lane("eight_triggers", async () => {
      const fixture = await createFixture(owner);
      const events: Readonly<{ eventId: string; recordId: string }>[] = [];
      for (let index = 0; index < contenders.length; index += 1)
        events.push(await buildEvent(owner, fixture));
      const outcomes = await Promise.all(
        contenders.map((contender, index) =>
          asRuntime(contender, trigger(fixture, events[index]!)),
        ),
      );
      assert.equal(
        outcomes.filter((outcome) => outcome.outcome === "queued").length,
        1,
      );
      assert.equal(
        outcomes.filter((outcome) => outcome.outcome === "coalesced").length,
        7,
      );
      const state = await buildState(owner, fixture);
      assert.deepEqual(state, {
        total: 1,
        queued: 1,
        composing: 0,
        published: 0,
        superseded: 0,
        requestCount: 8,
        versions: 0,
      });
    });

    // Two runs claim one build.
    await lane("two_claims", async () => {
      const fixture = await createFixture(owner);
      const queued = await asRuntime(
        first,
        trigger(fixture, await buildEvent(owner, fixture)),
      );
      assert.equal(queued.outcome, "queued");
      const result = await race(
        owner,
        first,
        second,
        {
          runtime: "provena_worker",
          sql: claimSql,
          args: [queued.buildId, "race-run-a"],
        },
        {
          runtime: "provena_worker",
          sql: claimSql,
          args: [queued.buildId, "race-run-b"],
        },
      );
      assert.equal(result.winner.outcome, "claimed");
      assert.equal(result.loser.outcome, "busy");
      const state = await buildState(owner, fixture);
      assert.equal(state.composing, 1);
      assert.equal(state.queued, 0);
    });

    // A trigger against the settlement of the composing build, settled first.
    await lane("settle_then_trigger", async () => {
      const fixture = await createFixture(owner);
      const build = await composingBuild(owner, first, fixture);
      const result = await race(
        owner,
        first,
        second,
        build.settle,
        trigger(fixture, await buildEvent(owner, fixture)),
      );
      assert.equal(result.winner.outcome, "published");
      assert.equal(result.loser.outcome, "queued");
      const state = await buildState(owner, fixture);
      assert.equal(state.published, 1);
      assert.equal(state.queued, 1);
      assert.equal(state.versions, 1);
    });

    // The same pair, the trigger first.
    await lane("trigger_then_settle", async () => {
      const fixture = await createFixture(owner);
      const build = await composingBuild(owner, first, fixture);
      const result = await race(
        owner,
        first,
        second,
        trigger(fixture, await buildEvent(owner, fixture)),
        build.settle,
      );
      assert.equal(result.winner.outcome, "queued");
      assert.ok(
        ["published", "superseded"].includes(result.loser.outcome),
        "the settlement ends the build whichever way the Brain moved",
      );
      const state = await buildState(owner, fixture);
      assert.equal(state.queued, 1);
      assert.equal(state.composing, 0);
      assert.equal(state.published + state.superseded, 1);
      assert.equal(state.versions, state.published);
    });

    // Two sweeps for a Company that is due.
    await lane("two_sweeps", async () => {
      const fixture = await createFixture(owner, lowestCompanyId());
      const result = await race(
        owner,
        first,
        second,
        {
          runtime: "provena_worker",
          sql: sweepSql,
          args: [25, randomUUID()],
        },
        {
          runtime: "provena_worker",
          sql: sweepSql,
          args: [25, randomUUID()],
        },
      );
      assert.equal(result.winner.outcome, "queued");
      assert.equal(result.loser.outcome, "queued");
      const state = await buildState(owner, fixture);
      assert.equal(state.total, 1);
      assert.equal(state.queued, 1);
    });

    // Two first publications of one Brain.
    await lane("two_first_publications", async () => {
      const fixture = await createFixture(owner);
      await brainOf(owner, first, fixture);
      const result = await race(
        owner,
        first,
        second,
        publish(fixture, 0, "First of two first publications."),
        publish(fixture, 0, "Second of two first publications."),
      );
      assert.equal(result.winner.outcome, "published");
      assert.equal(result.loser.outcome, "stale");
      assert.deepEqual(await brainState(owner, fixture), {
        versions: 1,
        withdrawn: 0,
        current: 1,
        lockVersion: 1,
      });
    });

    // A publication against the withdrawal of the live version, the publication first.
    await lane("publish_then_withdraw", async () => {
      const fixture = await createFixture(owner);
      await brainOf(owner, first, fixture);
      const live = await asRuntime(
        first,
        publish(fixture, 0, "The live version."),
      );
      assert.equal(live.outcome, "published");
      const liveId = String(live.versionId);
      const result = await race(
        owner,
        first,
        second,
        publish(fixture, 1, "Published before the withdrawal."),
        {
          runtime: "provena_migrator",
          sql: withdrawSql,
          args: [[liveId]],
        },
      );
      assert.equal(result.winner.outcome, "published");
      assert.equal(result.loser.pointerMovedCount, 0);
      assert.equal(result.loser.withdrawnCount, 1);
      assert.deepEqual(await brainState(owner, fixture), {
        versions: 2,
        withdrawn: 1,
        current: 2,
        lockVersion: 2,
      });
    });

    // The same pair, the withdrawal first.
    await lane("withdraw_then_publish", async () => {
      const fixture = await createFixture(owner);
      await brainOf(owner, first, fixture);
      const live = await asRuntime(
        first,
        publish(fixture, 0, "The live version."),
      );
      assert.equal(live.outcome, "published");
      const liveId = String(live.versionId);
      const result = await race(
        owner,
        first,
        second,
        {
          runtime: "provena_migrator",
          sql: withdrawSql,
          args: [[liveId]],
        },
        publish(fixture, 1, "Published after the withdrawal."),
      );
      assert.equal(result.winner.pointerMovedCount, 1);
      assert.equal(result.loser.outcome, "stale");
      assert.deepEqual(await brainState(owner, fixture), {
        versions: 1,
        withdrawn: 1,
        current: null,
        lockVersion: 2,
      });
    });

    // Eight triggers at once for one Role.
    await lane("role_eight_triggers", async () => {
      const fixture = await createFixture(owner);
      const roleId = await createRoleWithFact(owner, first, fixture);
      const events: Readonly<{ eventId: string; recordId: string }>[] = [];
      for (let index = 0; index < contenders.length; index += 1)
        events.push(await buildEvent(owner, fixture, roleId));
      const outcomes = await Promise.all(
        contenders.map((contender, index) =>
          asRuntime(contender, roleTrigger(fixture, events[index]!, roleId)),
        ),
      );
      assert.equal(
        outcomes.filter((outcome) => outcome.outcome === "queued").length,
        1,
      );
      assert.equal(
        outcomes.filter((outcome) => outcome.outcome === "coalesced").length,
        7,
      );
      assert.deepEqual(await roleBuildState(owner, roleId), {
        total: 1,
        queued: 1,
        requestCount: 8,
        brains: 1,
      });
    });

    // A Company trigger and a Role trigger of one Company together: one queued build for each Brain.
    await lane("company_and_role_triggers", async () => {
      const fixture = await createFixture(owner);
      const roleId = await createRoleWithFact(owner, owner, fixture);
      const [company, role] = await Promise.all([
        asRuntime(first, trigger(fixture, await buildEvent(owner, fixture))),
        asRuntime(
          second,
          roleTrigger(
            fixture,
            await buildEvent(owner, fixture, roleId),
            roleId,
          ),
        ),
      ]);
      assert.equal(company.outcome, "queued");
      assert.equal(role.outcome, "queued");
      assert.notEqual(company.buildId, role.buildId);
      const state = await buildState(owner, fixture);
      assert.equal(state.total, 2);
      assert.equal(state.queued, 2);
      assert.deepEqual(await roleBuildState(owner, roleId), {
        total: 1,
        queued: 1,
        requestCount: 1,
        brains: 1,
      });
    });

    // A sweep against the trigger that is queueing a Role's first build.
    await lane("role_trigger_then_sweep", async () => {
      const fixture = await createFixture(owner, lowestCompanyId());
      const roleId = await createRoleWithFact(owner, owner, fixture);
      const result = await race(
        owner,
        first,
        second,
        roleTrigger(fixture, await buildEvent(owner, fixture, roleId), roleId),
        {
          runtime: "provena_worker",
          sql: sweepSql,
          args: [25, randomUUID()],
        },
      );
      assert.equal(result.winner.outcome, "queued");
      assert.equal(result.loser.outcome, "queued");
      // Whichever came second either merged its request into the queued build or found the Role no
      // longer due, so the request count is one or two, never a second build.
      const state = await roleBuildState(owner, roleId);
      assert.deepEqual(
        { total: state.total, queued: state.queued, brains: state.brains },
        { total: 1, queued: 1, brains: 1 },
      );
      assert.ok([1, 2].includes(state.requestCount));
    });
  } finally {
    for (const connection of [first, second, ...contenders, owner]) {
      await connection.query("rollback").catch(() => undefined);
      await connection.end().catch(() => undefined);
    }
  }
}

async function main() {
  if (!parseContextBrainBuildConcurrencyArguments(process.argv.slice(2)))
    throw new Error("arguments");
  await verifyContextBrainBuildRaces(
    localClient,
    createLocalContextBrainBuildFixture,
  );
  console.log("Context brain build concurrency passed.");
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
)
  main().catch((error: unknown) => {
    console.error(
      error instanceof LaneError
        ? `Context brain build concurrency failed: ${error.reason}.`
        : `Context brain build concurrency failed: reason=${contextBrainBuildLaneReason(error)}.`,
    );
    process.exitCode = 1;
  });
