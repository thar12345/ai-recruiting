import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseAgentJobWatchConcurrencyArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

type ClientFactory = (name: string) => Client;

function localClient(name: string): Client {
  return new Client({
    application_name: `provena_agent_job_watch_${name}`,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
}

async function backendPid(connection: Client): Promise<number> {
  const result = await connection.query<{ pid: number }>(
    "select pg_backend_pid() as pid",
  );
  const pid = result.rows[0]?.pid;
  assert.ok(pid !== undefined, "A backend pid is required.");
  return pid;
}

async function requireBlockedBy(
  owner: Client,
  blockedPid: number,
  blockerPid: number,
): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const state = await owner.query<{ blocked: boolean }>(
      "select $2::integer = any(pg_blocking_pids($1::integer)) as blocked",
      [blockedPid, blockerPid],
    );
    if (state.rows[0]?.blocked === true) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("The contender did not block on the holder.");
}

type Outcome = { readonly outcome: string };

const runCount = 6;
const checklist = JSON.stringify({
  kind: "checklist",
  schemaVersion: 1,
  filters: { pool: [] },
  ranking: [],
  sort: "stable",
  requirements: [
    {
      id: "r1",
      kind: "employer",
      quantifier: "any",
      values: ["Synthetic Employer"],
    },
  ],
  definitions: [],
  notes: { assumptions: [], answers: [] },
});
const queryPlan = JSON.stringify({
  schemaVersion: 1,
  variants: [
    { query: "synthetic engineer one", numResults: 10 },
    { query: "synthetic engineer two", numResults: 10 },
    { query: "synthetic engineer three", numResults: 10 },
  ],
});

/**
 * Real sessions race the writes a job watch depends on. A status write on a
 * run takes the run's row, then (through the trigger) the watch and the
 * conversation, while the settle door that opens a watch takes the conversation,
 * the proposal and then reads the run under a share lock. The lanes below prove
 * that order never forms a cycle and that the watch ends in the run's own final
 * state whichever side commits first:
 *
 * (a) a status write on the run commits first: the settle waits on the run and
 *     opens its watch from the new status;
 * (b) the settle commits first: the status write waits on the run, and its
 *     trigger then finds the watch it opened;
 * (c) two status writes on two runs one conversation watches: both settle
 *     their watches and each adds its own note, in either order;
 * (d) a settle that holds the conversation makes a status write on another of
 *     the conversation's runs wait, and both finish;
 * (e) the same against the worker's terminal door (`fail_sourcing_run`, called
 *     under the claim token the page claim returned): a settle that commits
 *     first leaves the door's trigger to find the watch;
 * (f) and a door that commits first leaves the settle to open its watch from a
 *     run that already failed, with the chat's attention and a note.
 */
export async function verifyAgentJobWatchConcurrency(
  connect: ClientFactory = localClient,
): Promise<void> {
  const owner = connect("owner");
  const first = connect("first");
  const second = connect("second");
  const authUserId = randomUUID();
  const memberId = randomUUID();
  const companyId = randomUUID();
  const roles = Array.from({ length: runCount }, () => ({
    brainId: randomUUID(),
    brainVersionId: randomUUID(),
    id: randomUUID(),
    strategyId: randomUUID(),
    versionId: randomUUID(),
  }));
  let promptVersionId: string | null = null;
  let promptInserted = false;
  let fixtureStarted = false;

  const openTransaction = async (connection: Client) => {
    await connection.query("begin");
    await connection.query("set local role provena_web");
  };

  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
    fixtureStarted = true;
    await owner.query(
      "grant provena_web, provena_worker to postgres with inherit false, set true",
    );
    await owner.query("begin");
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Job Watch Member','active')",
      [memberId, authUserId, `agent-job-watch-${memberId}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic Job Watch Co',$2,'UTC',$3::uuid)",
      [companyId, `job-watch-${companyId}`, memberId],
    );
    for (const [index, role] of roles.entries()) {
      await owner.query(
        "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1::uuid,$2::uuid,$3,'active'::app.role_status,'UTC',$4::uuid)",
        [
          role.id,
          companyId,
          `Synthetic Job Watch Role ${String(index)}`,
          memberId,
        ],
      );
      await owner.query(
        "insert into app.role_brains(id,role_id) values($1::uuid,$2::uuid)",
        [role.brainId, role.id],
      );
      await owner.query(
        `insert into app.role_brain_versions(
           id, role_brain_id, version_number, source, schema_version,
           content_checksum, section_coverage_json, created_by_member_id)
         values($1::uuid,$2::uuid,1,'human_edit'::app.brain_version_source,1,$3,'{}'::jsonb,$4::uuid)`,
        [role.brainVersionId, role.brainId, `job-watch-${role.id}`, memberId],
      );
      await owner.query(
        `update app.role_brains
         set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
         where id = $2::uuid`,
        [role.brainVersionId, role.brainId],
      );
      await owner.query(
        `insert into app.strategies(id, role_id, current_version_id, latest_approved_version_id)
         values($1::uuid,$2::uuid,$3::uuid,$3::uuid)`,
        [role.strategyId, role.id, role.versionId],
      );
      await owner.query(
        `insert into app.strategy_versions(
           id, strategy_id, version_number, source, role_brain_version_id,
           filters_json, filters_display_text, criteria_display_text,
           change_reason, created_by_member_id, prompt_text, query_plan_json)
         values($1::uuid,$2::uuid,1,'human_edit'::app.strategy_version_source,$3::uuid,
           $4::jsonb,'Employer includes Synthetic','No preferences yet',
           'Synthetic job watch lane.',$5::uuid,'Synthetic engineers.',$6::jsonb)`,
        [
          role.versionId,
          role.strategyId,
          role.brainVersionId,
          checklist,
          memberId,
          queryPlan,
        ],
      );
    }
    const requested: string[] = [];
    const jobs: string[] = [];
    for (const role of roles) {
      const run = await owner.query<{
        job_id: string;
        outcome: string;
        run_id: string;
      }>(
        `select outcome, run_id, job_id from private.request_sourcing_run(
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, 0, 100, null::jsonb, $5::text,
           $6::uuid, 50, null::bigint, null::uuid, current_date, $7::uuid,
           'exa_search'::text, null::bigint, null::integer)`,
        [
          memberId,
          authUserId,
          role.id,
          role.versionId,
          `job-watch-${role.id}`,
          randomUUID(),
          role.strategyId,
        ],
      );
      assert.equal(run.rows[0]?.outcome, "created");
      requested.push(run.rows[0].run_id);
      jobs.push(run.rows[0].job_id);
    }
    const runIds = requested;
    const active = await owner.query<{ id: string }>(
      `select id from app.ai_prompt_versions
       where capability = 'agent_chat_turn'
         and activated_at is not null and retired_at is null`,
    );
    promptVersionId = active.rows[0]?.id ?? null;
    if (promptVersionId === null) {
      promptVersionId = randomUUID();
      promptInserted = true;
      await owner.query(
        `insert into app.ai_prompt_versions(
           id, capability, version_number, provider, model_default,
           prompt_template, output_schema_json, schema_hash)
         select $1::uuid, 'agent_chat_turn',
           coalesce(max(version_number), 0) + 1, 'synthetic-provider',
           'synthetic-model', 'Synthetic job watch prompt',
           '{"type":"object"}'::jsonb, 'sha256:synthetic-job-watch'
         from app.ai_prompt_versions where capability = 'agent_chat_turn'`,
        [promptVersionId],
      );
    }
    await owner.query("commit");
    if (promptInserted) {
      await owner.query("begin");
      await owner.query("set local role provena_migrator");
      await owner.query(
        "update app.ai_prompt_versions set activated_at = pg_catalog.clock_timestamp() where id = $1::uuid",
        [promptVersionId],
      );
      await owner.query("commit");
    }

    await first.query("set role provena_web");
    await second.query("set role provena_web");
    const firstPid = await backendPid(first);
    const secondPid = await backendPid(second);

    const started = await first.query<{
      outcome: string;
      conversation_id: string;
      turn_id: string;
      runner_token: string;
    }>(
      `select outcome, conversation_id, turn_id, runner_token
       from private.request_agent_turn(
         $1::uuid, $2::uuid, null, 'Race the job watches', null, null,
         $3::uuid, null, $4::uuid)`,
      [memberId, authUserId, randomUUID(), randomUUID()],
    );
    const turn = started.rows[0];
    assert.ok(turn && turn.outcome === "started");

    /** A proposal for the Role's run, confirmed and waiting for its settle. */
    const confirmed = async (
      index: number,
    ): Promise<{ confirmKey: string; proposalId: string }> => {
      const role = roles[index];
      assert.ok(role !== undefined);
      const callId = randomUUID();
      const begun = await first.query<Outcome>(
        `select outcome from private.begin_agent_tool_call(
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::text,
           'sourcing_propose_search', 1, 'spend', 'none', '{}'::jsonb)`,
        [
          memberId,
          authUserId,
          turn.turn_id,
          turn.runner_token,
          callId,
          `call-${callId}`,
        ],
      );
      assert.equal(begun.rows[0]?.outcome, "begun");
      const created = await first.query<
        Outcome & { proposal_id: string; proposal_sha256: string }
      >(
        `select outcome, proposal_id, proposal_sha256
         from private.create_agent_proposed_action(
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'spend',
           jsonb_build_object('roleId', $6::text, 'n', $7::text),
           '{}'::jsonb, '[]'::jsonb)`,
        [
          memberId,
          authUserId,
          turn.turn_id,
          turn.runner_token,
          callId,
          role.id,
          callId,
        ],
      );
      const proposal = created.rows[0];
      assert.ok(proposal && proposal.outcome === "created");
      const settled = await first.query<Outcome>(
        `select outcome from private.settle_agent_tool_call(
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'proposed', null,
           'sourcing_run_proposal',
           jsonb_build_object('status', 'proposed', 'proposalId', $6::uuid, 'data', '{}'::jsonb),
           jsonb_build_object('proposalId', $6::uuid, 'status', 'proposed'),
           null)`,
        [
          memberId,
          authUserId,
          turn.turn_id,
          turn.runner_token,
          callId,
          proposal.proposal_id,
        ],
      );
      assert.equal(settled.rows[0]?.outcome, "settled");
      const confirmKey = randomUUID();
      const begin = await first.query<Outcome>(
        `select outcome from private.begin_agent_proposed_action(
           $1::uuid, $2::uuid, $3::uuid, $4::text, '{}'::text[], $5::uuid)`,
        [
          memberId,
          authUserId,
          proposal.proposal_id,
          proposal.proposal_sha256,
          confirmKey,
        ],
      );
      assert.equal(begin.rows[0]?.outcome, "begun");
      return { confirmKey, proposalId: proposal.proposal_id };
    };
    const settleSql = `select outcome from private.settle_agent_proposed_action(
      $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'executed', 'run_requested',
      jsonb_build_object('runId', $5::text), $6::uuid)`;
    const settle = (
      connection: Client,
      proposal: { confirmKey: string; proposalId: string },
      runId: string,
    ) =>
      connection.query<Outcome>(settleSql, [
        memberId,
        authUserId,
        proposal.proposalId,
        proposal.confirmKey,
        runId,
        randomUUID(),
      ]);
    const writeStatus = (connection: Client, runId: string, status: string) =>
      connection.query(
        `update app.sourcing_runs
         set status = $2::app.run_status,
           completed_at = case when $2::text in ('completed', 'failed', 'cancelled')
             then pg_catalog.clock_timestamp() end,
           failure_code = case when $2::text = 'failed' then 'workflow_retries_exhausted' end
         where id = $1::uuid`,
        [runId, status],
      );
    const openStatusTransaction = async (connection: Client) => {
      await connection.query("begin");
      await connection.query("set local role provena_migrator");
    };
    const watchState = async (runId: string): Promise<string | null> => {
      await owner.query("begin read only");
      await owner.query("set local role provena_migrator");
      const rows = await owner.query<{ state: string }>(
        "select state from app.agent_job_watches where resource_id = $1::uuid",
        [runId],
      );
      await owner.query("commit");
      return rows.rows[0]?.state ?? null;
    };
    const conversationNotes = async (): Promise<number> => {
      await owner.query("begin read only");
      await owner.query("set local role provena_migrator");
      const rows = await owner.query<{ count: number }>(
        `select count(*)::integer as count from app.agent_messages
         where conversation_id = $1::uuid and text like 'Job %'`,
        [turn.conversation_id],
      );
      await owner.query("commit");
      return rows.rows[0]?.count ?? 0;
    };
    const [run0, run1, run2, run3, run4, run5] = runIds;
    const [, , , , job4, job5] = jobs;
    assert.ok(
      run0 !== undefined &&
        run1 !== undefined &&
        run2 !== undefined &&
        run3 !== undefined &&
        run4 !== undefined &&
        run5 !== undefined &&
        job4 !== undefined &&
        job5 !== undefined,
    );

    /** The worker's own claim of a run's first page, committed, as the scan does. */
    const claimed = async (jobId: string): Promise<string> => {
      await second.query("begin");
      await second.query("set local role provena_worker");
      const page = await second.query<{
        claim_token: string;
        outcome: string;
      }>(
        "select outcome, claim_token from private.claim_sourcing_run_page_v2($1::uuid, 1)",
        [jobId],
      );
      assert.equal(page.rows[0]?.outcome, "page");
      await second.query("commit");
      assert.ok(page.rows[0]?.claim_token);
      return page.rows[0].claim_token;
    };
    /** The worker's terminal door for a claimed run. */
    const workerFails = (jobId: string, claimToken: string) =>
      second.query<Outcome>(
        `select outcome from private.fail_sourcing_run(
           $1::uuid, $2::uuid, 'provider_timeout', null::bigint)`,
        [jobId, claimToken],
      );

    // (a) A status write that commits first: the settle waits on the run, then
    // opens its watch from the status the write left.
    const proposalA = await confirmed(0);
    await openStatusTransaction(second);
    await writeStatus(second, run0, "running");
    await openTransaction(first);
    const settleA = settle(first, proposalA, run0).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    await requireBlockedBy(owner, firstPid, secondPid);
    await second.query("commit");
    const settledA = await settleA;
    assert.ok(!("error" in settledA), "The settle must not fail or deadlock.");
    assert.equal(settledA.result.rows[0]?.outcome, "settled");
    await first.query("commit");
    assert.equal(await watchState(run0), "searching");

    // (b) A settle that commits first: the status write waits on the run, and
    // its trigger finds the watch the settle opened.
    const proposalB = await confirmed(1);
    await openTransaction(first);
    assert.equal(
      (await settle(first, proposalB, run1)).rows[0]?.outcome,
      "settled",
    );
    await openStatusTransaction(second);
    const writeB = writeStatus(second, run1, "running").then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    await requireBlockedBy(owner, secondPid, firstPid);
    await first.query("commit");
    const wroteB = await writeB;
    assert.ok(!("error" in wroteB), "The status write must not fail.");
    await second.query("commit");
    assert.equal(
      await watchState(run1),
      "searching",
      "The watch follows the run, not the state it was opened in.",
    );

    // (c) Two status writes on two runs of one conversation: each settles its
    // own watch and adds its own note, whichever commits first.
    const notesBefore = await conversationNotes();
    await openStatusTransaction(first);
    await writeStatus(first, run0, "completed");
    await openStatusTransaction(second);
    const writeC = writeStatus(second, run1, "completed").then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    await requireBlockedBy(owner, secondPid, firstPid);
    await first.query("commit");
    const wroteC = await writeC;
    assert.ok(!("error" in wroteC), "The second status write must not fail.");
    await second.query("commit");
    assert.equal(await watchState(run0), "done");
    assert.equal(await watchState(run1), "done");
    assert.equal(
      (await conversationNotes()) - notesBefore,
      2,
      "Both notifications land.",
    );
    await owner.query("begin read only");
    await owner.query("set local role provena_migrator");
    const ordinals = await owner.query<{ distinct: number; total: number }>(
      `select count(distinct ordinal)::integer as distinct, count(*)::integer as total
       from app.agent_messages where conversation_id = $1::uuid`,
      [turn.conversation_id],
    );
    await owner.query("commit");
    assert.equal(
      ordinals.rows[0]?.distinct,
      ordinals.rows[0]?.total,
      "Each note has an ordinal of its own.",
    );

    // (d) A settle that holds the conversation makes a status write on another
    // of its runs wait, and both finish.
    const proposalD = await confirmed(2);
    await openTransaction(first);
    assert.equal(
      (await settle(first, proposalD, run2)).rows[0]?.outcome,
      "settled",
    );
    await openStatusTransaction(second);
    const writeD = writeStatus(second, run0, "failed").then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    await requireBlockedBy(owner, secondPid, firstPid);
    await first.query("commit");
    const wroteD = await writeD;
    assert.ok(!("error" in wroteD), "The status write must not fail.");
    await second.query("commit");
    assert.equal(await watchState(run0), "failed");
    assert.equal(await watchState(run2), "queued");
    assert.equal(
      await watchState(run3),
      null,
      "An unwatched run has no watch.",
    );

    // (e) A settle that commits first leaves the worker's terminal door waiting
    // on the run, and its trigger then finds the watch the settle opened.
    const tokenE = await claimed(job4);
    const proposalE = await confirmed(4);
    await openTransaction(first);
    assert.equal(
      (await settle(first, proposalE, run4)).rows[0]?.outcome,
      "settled",
    );
    await second.query("begin");
    await second.query("set local role provena_worker");
    const failE = workerFails(job4, tokenE).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    await requireBlockedBy(owner, secondPid, firstPid);
    await first.query("commit");
    const failedE = await failE;
    assert.ok(!("error" in failedE), "The worker's door must not fail.");
    assert.equal(failedE.result.rows[0]?.outcome, "failed");
    await second.query("commit");
    assert.equal(
      await watchState(run4),
      "failed",
      "The watch follows the worker's terminal door.",
    );

    // (f) The worker's terminal door commits first: the settle waits on the run
    // and opens its watch already failed, with the chat marked and a note.
    const tokenF = await claimed(job5);
    const proposalF = await confirmed(5);
    const notesF = await conversationNotes();
    await second.query("begin");
    await second.query("set local role provena_worker");
    assert.equal((await workerFails(job5, tokenF)).rows[0]?.outcome, "failed");
    await openTransaction(first);
    const settleF = settle(first, proposalF, run5).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    await requireBlockedBy(owner, firstPid, secondPid);
    await second.query("commit");
    const settledF = await settleF;
    assert.ok(!("error" in settledF), "The settle must not fail or deadlock.");
    assert.equal(settledF.result.rows[0]?.outcome, "settled");
    await first.query("commit");
    assert.equal(await watchState(run5), "failed");
    assert.equal(
      (await conversationNotes()) - notesF,
      1,
      "A run that had already settled still leaves its note.",
    );

    console.log("Agent job watch concurrency passed.");
  } finally {
    for (const connection of [first, second]) {
      await connection.query("rollback").catch(() => undefined);
    }
    let cleanupFailed = false;
    if (fixtureStarted) {
      try {
        await owner.query("rollback").catch(() => undefined);
        await owner.query("begin");
        await owner.query("set local session_replication_role = replica");
        await owner.query("set local role provena_migrator");
        const owned =
          "(select id from app.agent_conversations where owner_member_id = $1::uuid)";
        const runs =
          "(select id from app.sourcing_runs where requested_by_member_id = $1::uuid)";
        const turns = await owner.query<{ ai_run_id: string }>(
          "select ai_run_id from app.agent_turns where requested_by_member_id = $1::uuid",
          [memberId],
        );
        await owner.query(
          `delete from app.agent_job_watches where conversation_id in ${owned}`,
          [memberId],
        );
        await owner.query(
          `delete from app.agent_proposed_actions where conversation_id in ${owned}`,
          [memberId],
        );
        await owner.query(
          `delete from app.agent_tool_calls where conversation_id in ${owned}`,
          [memberId],
        );
        await owner.query(
          `delete from app.agent_messages where conversation_id in ${owned}`,
          [memberId],
        );
        await owner.query(
          "delete from app.agent_turns where requested_by_member_id = $1::uuid",
          [memberId],
        );
        await owner.query(
          "delete from app.ai_runs where id = any($1::uuid[])",
          [turns.rows.map((row) => row.ai_run_id)],
        );
        await owner.query(
          "delete from app.agent_conversations where owner_member_id = $1::uuid",
          [memberId],
        );
        await owner.query(
          `delete from app.outbox_events
           where aggregate_type = 'sourcing_run' and aggregate_id in ${runs}`,
          [memberId],
        );
        await owner.query(
          `delete from app.idempotency_records
           where resource_type = 'sourcing_run' and resource_id in ${runs}`,
          [memberId],
        );
        await owner.query(
          `delete from app.job_runs where subject_id in ${runs}`,
          [memberId],
        );
        await owner.query(
          "delete from app.sourcing_runs where requested_by_member_id = $1::uuid",
          [memberId],
        );
        const roleIds = roles.map((role) => role.id);
        await owner.query(
          "delete from app.strategies where role_id = any($1::uuid[])",
          [roleIds],
        );
        await owner.query(
          "delete from app.strategy_versions where created_by_member_id = $1::uuid",
          [memberId],
        );
        await owner.query(
          "delete from app.role_brains where role_id = any($1::uuid[])",
          [roleIds],
        );
        await owner.query(
          "delete from app.role_brain_versions where created_by_member_id = $1::uuid",
          [memberId],
        );
        await owner.query("delete from app.roles where id = any($1::uuid[])", [
          roleIds,
        ]);
        await owner.query("delete from app.companies where id = $1::uuid", [
          companyId,
        ]);
        await owner.query(
          "delete from app.audit_events where member_id = $1::uuid",
          [memberId],
        );
        await owner.query("delete from app.members where id = $1::uuid", [
          memberId,
        ]);
        if (promptInserted && promptVersionId !== null) {
          await owner.query(
            "update app.ai_prompt_versions set retired_at = pg_catalog.clock_timestamp() where id = $1::uuid",
            [promptVersionId],
          );
        }
        await owner.query("commit");
        await owner.query("delete from auth.users where id = $1::uuid", [
          authUserId,
        ]);
      } catch {
        cleanupFailed = true;
        await owner.query("rollback").catch(() => undefined);
        console.error("Agent job watch concurrency cleanup failed.");
      }
    }
    for (const connection of [first, second, owner])
      await connection.end().catch(() => undefined);
    if (cleanupFailed) process.exitCode = 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  if (!parseAgentJobWatchConcurrencyArguments(process.argv.slice(2))) {
    console.error(
      "Usage: pnpm test:agent-job-watch-concurrency (requires --confirm-disposable-local and --database-port=54322)",
    );
    process.exitCode = 2;
  } else {
    verifyAgentJobWatchConcurrency().catch((error: unknown) => {
      // Only the lane's own assertions are echoed; a database error may quote data.
      console.error(
        error instanceof assert.AssertionError ||
          (error instanceof Error && error.message.startsWith("The "))
          ? `Agent job watch concurrency failed: ${error.message}`
          : "Agent job watch concurrency failed.",
      );
      process.exitCode = 1;
    });
  }
}
