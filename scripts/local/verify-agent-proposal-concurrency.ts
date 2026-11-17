import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import {
  executeProposedAction,
  type ExecuteProposedActionResult,
  type ProposalExecutorPorts,
} from "../../packages/agent-tools/src/confirmation/index.ts";
import { candidateDecisionBatchResultSchema } from "../../packages/contracts/src/index.ts";
import {
  createDatabase,
  type Database,
} from "../../packages/database/src/client.ts";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { localWebDatabaseUrl } from "./environment.js";

export function parseAgentProposalConcurrencyArguments(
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
    application_name: `provena_agent_proposal_${name}`,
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
  throw new Error("The proposal contender did not block on the winner.");
}

type Outcome = { readonly outcome: string };

/** People in one confirmed batch: the most the tool proposes, so the lease is tested at its worst. */
const batchSize = 50;
/** The plan's risk threshold: a batch that takes longer than this inside the 60 second lease needs the owner. */
const batchBudgetMilliseconds = 20_000;

type BatchFixture = Readonly<{
  candidacies: readonly string[];
  profiles: readonly string[];
  results: readonly string[];
  role: string;
  run: string;
  strategy: string;
}>;

/**
 * A finished run of `count` people, sourced through the production ingestion
 * doors like the candidate review race lane's, so the real approve and reject
 * doors decide real rows. The Member owns the Company, which any active Member
 * may decide for.
 */
async function seedBatchRun(
  seeder: Client,
  memberId: string,
  authUserId: string,
  count: number,
): Promise<BatchFixture> {
  const company = randomUUID();
  const role = randomUUID();
  const brain = randomUUID();
  const brainVersion = randomUUID();
  const strategyId = randomUUID();
  const strategy = randomUUID();
  await seeder.query("begin");
  try {
    await seeder.query("set local role provena_migrator");
    await seeder.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1,'Batch race',$2,'UTC',$3)",
      [company, `batch-race-${company}`, memberId],
    );
    await seeder.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1,$2,'Batch race','active','UTC',$3)",
      [role, company, memberId],
    );
    await seeder.query(
      "insert into app.role_brains(id,role_id) values($1,$2)",
      [brain, role],
    );
    await seeder.query(
      "insert into app.role_brain_versions(id,role_brain_id,version_number,source,schema_version,content_checksum,section_coverage_json,created_by_member_id) values($1,$2,1,'human_edit',1,$3,'{}',$4)",
      [brainVersion, brain, randomUUID(), memberId],
    );
    await seeder.query(
      "update app.role_brains set current_version_id=$2,latest_approved_version_id=$2 where id=$1",
      [brain, brainVersion],
    );
    await seeder.query("insert into app.strategies(id,role_id) values($1,$2)", [
      strategyId,
      role,
    ]);
    await seeder.query(
      `insert into app.strategy_versions(id,strategy_id,version_number,source,role_brain_version_id,filters_json,filters_display_text,criteria_display_text,change_reason,created_by_member_id)
       values($1,$2,1,'human_edit',$3,'{"filters":[{"field":"current_title","mode":"include","values":["Engineer"],"companyIds":null,"min":null,"max":null,"radiusKm":null}],"ranking":[],"sort":"stable"}','All','None','batch race',$4)`,
      [strategy, strategyId, brainVersion, memberId],
    );
    await seeder.query(
      "update app.strategies set current_version_id=$2,latest_approved_version_id=$2 where id=$1",
      [strategyId, strategy],
    );
    const request = await seeder.query<{ job_id: string; run_id: string }>(
      "select job_id,run_id from private.request_sourcing_run($1,$2,$3,$4,null,300,null,$5,$6)",
      [
        memberId,
        authUserId,
        role,
        strategy,
        `batch-${randomUUID()}`,
        randomUUID(),
      ],
    );
    const { job_id: job, run_id: run } = request.rows[0] ?? {};
    assert.ok(job !== undefined && run !== undefined, "The batch run starts.");
    const claim = await seeder.query<{ claim_token: string }>(
      "select claim_token from private.claim_sourcing_run($1)",
      [job],
    );
    const claimToken = claim.rows[0]?.claim_token;
    assert.ok(claimToken !== undefined, "The batch run is claimed.");
    const people = Array.from({ length: count }, (_, index) => ({
      contentChecksum: randomUUID(),
      currentCompanyName: "Fixture",
      currentTitle: "Engineer",
      firstName: "Batch",
      fullName: `Batch ${String(index + 1)}`,
      headline: "Engineer",
      lastName: String(index + 1),
      linkedinUrl: `https://www.linkedin.com/in/${randomUUID()}`,
      matchRank: index + 1,
      matchScore: 100 - (index % 90),
      photoUrl: null,
      profileJson: {
        currentEmployment: [],
        fullName: `Batch ${String(index + 1)}`,
        linkedinUrl: `https://www.linkedin.com/in/${randomUUID()}`,
        location: "Toronto",
        pastEmployment: [],
        photoUrl: null,
        schemaVersion: 2,
        schools: [],
      },
      providerPersonId: `batch-${randomUUID()}`,
      providerRank: index + 1,
      signalScores: {
        criteria: [],
        facts: {
          tenure: { averageMonths: null, currentMonths: null, employers: 0 },
          trajectory: { label: "unknown", promotions: 0, spanMonths: null },
        },
        judgementPending: 0,
        schemaVersion: 1,
      },
    }));
    // The door takes at most 100 rows at a time.
    for (let from = 0; from < people.length; from += 50) {
      await seeder.query(
        "select outcome from private.persist_sourcing_run_chunk($1,$2,$3::jsonb)",
        [job, claimToken, JSON.stringify(people.slice(from, from + 50))],
      );
    }
    await seeder.query(
      "select outcome from private.complete_sourcing_run($1,$2,$3,$3,null)",
      [job, claimToken, count],
    );
    const rows = await seeder.query<{
      candidacy_id: string;
      id: string;
      profile_snapshot_id: string;
    }>(
      "select id,candidacy_id,profile_snapshot_id from app.sourcing_run_results where sourcing_run_id=$1 order by match_rank",
      [run],
    );
    assert.equal(rows.rows.length, count, "Every person of the run is stored.");
    await seeder.query("commit");
    return {
      candidacies: rows.rows.map((row) => row.candidacy_id),
      profiles: rows.rows.map((row) => row.profile_snapshot_id),
      results: rows.rows.map((row) => row.id),
      role,
      run,
      strategy,
    };
  } catch (error) {
    await seeder.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * Real sessions race the doors that make a confirmation happen once. A confirm
 * races a confirm (a double click or two tabs), a dismiss, a takeover after a
 * crash and a settle. Cases that must queue hold the first transaction open,
 * start the second call without awaiting it, prove with pg_blocking_pids that it
 * waits behind the first, release the first and check what the second sees. The
 * stand-in executor counts how many sessions were told to run it: the command
 * behind a confirmation is idempotent by proposal id, but the door must still
 * hand it to one click at a time.
 */
export async function verifyAgentProposalConcurrency(
  connect: ClientFactory = localClient,
): Promise<void> {
  const owner = connect("owner");
  const first = connect("first");
  const second = connect("second");
  const crowd = Array.from({ length: 5 }, (_, index) =>
    connect(`crowd_${String(index)}`),
  );
  const authUserId = randomUUID();
  const memberId = randomUUID();
  let promptVersionId: string | null = null;
  let promptInserted = false;
  let fixtureStarted = false;
  let batchSeeded = false;

  const webSession = async (connection: Client) => {
    await connection.query("set role provena_web");
  };
  const openTransaction = async (connection: Client) => {
    await connection.query("begin");
    await connection.query("set local role provena_web");
  };

  try {
    await Promise.all([
      owner.connect(),
      first.connect(),
      second.connect(),
      ...crowd.map((connection) => connection.connect()),
    ]);
    fixtureStarted = true;
    await owner.query(
      "grant provena_web to postgres with inherit false, set true",
    );
    await owner.query("begin");
    await owner.query("insert into auth.users(id) values($1::uuid)", [
      authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Agent Proposal Member','active')",
      [memberId, authUserId, `agent-proposal-${memberId}@example.test`],
    );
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
           'synthetic-model', 'Synthetic agent proposal prompt',
           '{"type":"object"}'::jsonb, 'sha256:synthetic-agent-proposal'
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

    await webSession(first);
    await webSession(second);
    for (const connection of crowd) await webSession(connection);
    const firstPid = await backendPid(first);
    const secondPid = await backendPid(second);

    // A running turn that proposes: each race gets a proposal of its own.
    const started = await first.query<{
      outcome: string;
      conversation_id: string;
      turn_id: string;
      runner_token: string;
    }>(
      `select outcome, conversation_id, turn_id, runner_token
       from private.request_agent_turn(
         $1::uuid, $2::uuid, null, 'Race the confirmation', null, null,
         $3::uuid, null, $4::uuid)`,
      [memberId, authUserId, randomUUID(), randomUUID()],
    );
    const turn = started.rows[0];
    assert.ok(turn && turn.outcome === "started");

    const propose = async (): Promise<{ id: string; sha: string }> => {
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
           jsonb_build_object('race', $6::text), '{}'::jsonb, '[]'::jsonb)`,
        [memberId, authUserId, turn.turn_id, turn.runner_token, callId, callId],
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
      return { id: proposal.proposal_id, sha: proposal.proposal_sha256 };
    };

    const beginSql = `select outcome from private.begin_agent_proposed_action(
      $1::uuid, $2::uuid, $3::uuid, $4::text, '{}'::text[], $5::uuid)`;
    const begin = (
      connection: Client,
      proposal: { id: string; sha: string },
      key: string,
    ) =>
      connection.query<Outcome>(beginSql, [
        memberId,
        authUserId,
        proposal.id,
        proposal.sha,
        key,
      ]);
    const settleSql = `select outcome from private.settle_agent_proposed_action(
      $1::uuid, $2::uuid, $3::uuid, $4::uuid, 'executed', 'run_requested',
      '{"runId": "synthetic"}'::jsonb, $5::uuid)`;
    const settle = (
      connection: Client,
      proposal: { id: string },
      key: string,
    ) =>
      connection.query<Outcome>(settleSql, [
        memberId,
        authUserId,
        proposal.id,
        key,
        randomUUID(),
      ]);
    const lapseLease = async (proposal: { id: string }) => {
      await owner.query("begin");
      await owner.query("set local role provena_migrator");
      await owner.query(
        `update app.agent_proposed_actions
         set confirming_lease_expires_at = pg_catalog.clock_timestamp() - interval '1 second'
         where id = $1::uuid and status = 'confirming'`,
        [proposal.id],
      );
      await owner.query("commit");
    };

    /** Runs `blocked` behind `holder`'s open transaction and returns its rows. */
    const queued = async (
      holderConnection: Client,
      blockedConnection: Client,
      blocked: () => Promise<{ rows: readonly Outcome[] }>,
    ): Promise<string | undefined> => {
      const waiting = blocked().then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
      try {
        await requireBlockedBy(
          owner,
          holderConnection === first ? secondPid : firstPid,
          holderConnection === first ? firstPid : secondPid,
        );
        await holderConnection.query("commit");
      } catch (error) {
        await holderConnection.query("rollback");
        await waiting;
        await blockedConnection.query("rollback");
        throw error;
      }
      const resolved = await waiting;
      if ("error" in resolved) throw new Error("The waiting call failed.");
      await blockedConnection.query("commit");
      return resolved.result.rows[0]?.outcome;
    };

    // (a) Five clicks at once with five keys: exactly one is told to execute.
    const crowded = await propose();
    const answers = await Promise.all(
      crowd.map(async (connection) => {
        const result = await begin(connection, crowded, randomUUID());
        return result.rows[0]?.outcome;
      }),
    );
    const begunCount = answers.filter((outcome) => outcome === "begun").length;
    assert.equal(begunCount, 1, "Exactly one click begins the proposal.");
    assert.deepEqual(
      answers.filter((outcome) => outcome !== "begun"),
      Array.from({ length: 4 }, () => "in_progress"),
    );

    // (b) A confirm that commits first leaves a waiting dismiss refused.
    const confirmFirst = await propose();
    await openTransaction(first);
    const confirmKey = randomUUID();
    assert.equal(
      (await begin(first, confirmFirst, confirmKey)).rows[0]?.outcome,
      "begun",
    );
    await openTransaction(second);
    const dismissOutcome = await queued(first, second, () =>
      second.query<Outcome>(
        `select outcome from private.dismiss_agent_proposed_action(
           $1::uuid, $2::uuid, $3::uuid, 0, $4::uuid)`,
        [memberId, authUserId, confirmFirst.id, randomUUID()],
      ),
    );
    assert.equal(dismissOutcome, "in_progress");

    // (c) A dismiss that commits first leaves a waiting confirm refused.
    const dismissFirst = await propose();
    await openTransaction(first);
    const dismissed = await first.query<Outcome>(
      `select outcome from private.dismiss_agent_proposed_action(
         $1::uuid, $2::uuid, $3::uuid, 0, $4::uuid)`,
      [memberId, authUserId, dismissFirst.id, randomUUID()],
    );
    assert.equal(dismissed.rows[0]?.outcome, "dismissed");
    await openTransaction(second);
    const confirmAfter = await queued(first, second, () =>
      begin(second, dismissFirst, randomUUID()),
    );
    assert.equal(confirmAfter, "already_settled");

    // (d) A crash between begin and settle: the lease passes and two clicks race
    // to take the proposal over. One is told to execute; the one that held it
    // before can no longer settle it.
    const crashed = await propose();
    const crashedKey = randomUUID();
    assert.equal(
      (await begin(first, crashed, crashedKey)).rows[0]?.outcome,
      "begun",
    );
    await lapseLease(crashed);
    const takeoverKeys = [randomUUID(), randomUUID()] as const;
    await openTransaction(first);
    assert.equal(
      (await begin(first, crashed, takeoverKeys[0])).rows[0]?.outcome,
      "begun",
    );
    await openTransaction(second);
    const takeoverLoser = await queued(first, second, () =>
      begin(second, crashed, takeoverKeys[1]),
    );
    assert.equal(takeoverLoser, "in_progress");
    assert.equal(
      (await settle(first, crashed, crashedKey)).rows[0]?.outcome,
      "stale",
    );
    assert.equal(
      (await settle(first, crashed, takeoverKeys[0])).rows[0]?.outcome,
      "settled",
    );
    assert.equal(
      (await begin(first, crashed, takeoverKeys[0])).rows[0]?.outcome,
      "replayed",
    );

    // (e) A settle that commits first leaves a waiting takeover with the result.
    const racing = await propose();
    const racingKey = randomUUID();
    assert.equal(
      (await begin(first, racing, racingKey)).rows[0]?.outcome,
      "begun",
    );
    await lapseLease(racing);
    await openTransaction(first);
    const settledFirst = await settle(first, racing, racingKey);
    assert.equal(settledFirst.rows[0]?.outcome, "settled");
    await openTransaction(second);
    const lateTakeover = await queued(first, second, () =>
      begin(second, racing, randomUUID()),
    );
    assert.equal(lateTakeover, "already_settled");

    // (f) A takeover that commits first leaves a waiting settle from the click
    // that lost the proposal stale.
    const handedOver = await propose();
    const loserKey = randomUUID();
    assert.equal(
      (await begin(first, handedOver, loserKey)).rows[0]?.outcome,
      "begun",
    );
    await lapseLease(handedOver);
    await openTransaction(first);
    assert.equal(
      (await begin(first, handedOver, randomUUID())).rows[0]?.outcome,
      "begun",
    );
    await openTransaction(second);
    const lateSettle = await queued(first, second, () =>
      settle(second, handedOver, loserKey),
    );
    assert.equal(lateSettle, "stale");

    // (g) What a confirmation writes is attributed to its proposal, with the
    // clicking Member as actor, while the click holds the proposal. A click that
    // lost it to a takeover is refused by the database, and its write rolls back.
    // The Member-audited rename door stands in for the command behind a
    // confirmation: the trigger treats every door's audit row alike.
    const conversationId = started.rows[0]?.conversation_id;
    assert.ok(conversationId !== undefined);
    const proposalContext = (proposal: { id: string }, key: string): string =>
      JSON.stringify({
        confirmKey: key,
        kind: "proposal",
        proposedActionId: proposal.id,
        v: 1,
      });
    /** One door call inside its own transaction, under the given context. */
    const writeUnder = async (
      connection: Client,
      context: string,
      title: string,
    ): Promise<{ code: string | null; outcome: string | null }> => {
      await openTransaction(connection);
      try {
        await connection.query(
          "select pg_catalog.set_config('provena.agent_context', $1::text, true)",
          [context],
        );
        const head = await connection.query<{ version: string }>(
          `select conversation_json ->> 'lockVersion' as version
           from private.load_agent_conversation_head($1::uuid, $2::uuid, $3::uuid)`,
          [memberId, authUserId, conversationId],
        );
        const renamed = await connection.query<Outcome>(
          `select outcome from private.rename_agent_conversation(
             $1::uuid, $2::uuid, $3::uuid, $4::bigint, $5::text, 'agent', $6::uuid)`,
          [
            memberId,
            authUserId,
            conversationId,
            head.rows[0]?.version,
            title,
            randomUUID(),
          ],
        );
        await connection.query("commit");
        return { code: null, outcome: renamed.rows[0]?.outcome ?? null };
      } catch (error) {
        await connection.query("rollback");
        const code =
          typeof error === "object" && error !== null && "code" in error
            ? String((error as { code: unknown }).code)
            : "unknown";
        return { code, outcome: null };
      }
    };
    const stampedBy = async (proposal: { id: string }, action: string) => {
      await owner.query("begin isolation level repeatable read read only");
      await owner.query("set local role provena_migrator");
      const rows = await owner.query<{
        actor_kind: string;
        agent_proposed_action_id: string | null;
        agent_turn_id: string | null;
        member_id: string | null;
      }>(
        `select actor_kind::text as actor_kind, member_id, agent_turn_id,
           agent_proposed_action_id
         from app.audit_events
         where action = $2::text and agent_proposed_action_id = $1::uuid`,
        [proposal.id, action],
      );
      await owner.query("commit");
      return rows.rows;
    };

    const attributed = await propose();
    const attributedKey = randomUUID();
    assert.equal(
      (await begin(first, attributed, attributedKey)).rows[0]?.outcome,
      "begun",
    );
    assert.deepEqual(
      await writeUnder(
        first,
        proposalContext(attributed, attributedKey),
        "Attributed rename",
      ),
      { code: null, outcome: "renamed" },
    );
    assert.deepEqual(
      await stampedBy(attributed, "agent.conversation_renamed"),
      [
        {
          actor_kind: "member",
          agent_proposed_action_id: attributed.id,
          agent_turn_id: null,
          member_id: memberId,
        },
      ],
      "The confirmed write is attributed to the proposal and to the clicker.",
    );
    assert.equal(
      (await settle(first, attributed, attributedKey)).rows[0]?.outcome,
      "settled",
    );
    assert.equal(
      (await stampedBy(attributed, "agent.proposed_action_settled")).length,
      1,
      "Settling names its own proposal.",
    );
    assert.equal(
      (
        await writeUnder(
          first,
          proposalContext(attributed, attributedKey),
          "After settling",
        )
      ).code,
      "42501",
      "A settled proposal is no longer a confirmation to write under.",
    );

    const handedOverKeys = [randomUUID(), randomUUID()] as const;
    const stolen = await propose();
    assert.equal(
      (await begin(first, stolen, handedOverKeys[0])).rows[0]?.outcome,
      "begun",
    );
    await lapseLease(stolen);
    assert.equal(
      (await begin(second, stolen, handedOverKeys[1])).rows[0]?.outcome,
      "begun",
    );
    assert.equal(
      (
        await writeUnder(
          first,
          proposalContext(stolen, handedOverKeys[0]),
          "Stale click rename",
        )
      ).code,
      "42501",
      "The click that lost the proposal to a takeover cannot write.",
    );
    assert.equal(
      (await stampedBy(stolen, "agent.conversation_renamed")).length,
      0,
      "The stale click's write left no audit row.",
    );
    assert.deepEqual(
      await writeUnder(
        second,
        proposalContext(stolen, handedOverKeys[1]),
        "Takeover rename",
      ),
      { code: null, outcome: "renamed" },
    );
    assert.equal(
      (await stampedBy(stolen, "agent.conversation_renamed")).length,
      1,
      "The click that holds the proposal writes under it.",
    );

    await owner.query("begin isolation level repeatable read read only");
    await owner.query("set local role provena_migrator");
    const state = await owner.query<{ status: string; count: number }>(
      `select status, count(*)::integer as count
       from app.agent_proposed_actions
       where owner_member_id = $1::uuid
       group by status order by status`,
      [memberId],
    );
    await owner.query("commit");
    assert.deepEqual(state.rows, [
      { count: 4, status: "confirming" },
      { count: 1, status: "dismissed" },
      { count: 3, status: "executed" },
    ]);

    // (h) A confirmed batch of fifty people, through the real tool package's
    // confirm path and the real database adapter: every person is decided once
    // under the proposal's context, a removed person is not decided, a crash
    // part-way is taken over without deciding anyone twice, two clicks at once
    // decide each person once, and the whole batch fits the lease with room.
    // Sourcing a run of this size takes longer than a door call, so this
    // connection has a longer query limit than the lane's others.
    const seeder = new Client({
      application_name: "provena_agent_proposal_batch_seeder",
      connectionString: resolveLocalDatabaseConnectionUrl(),
      connectionTimeoutMillis: 10_000,
      query_timeout: 120_000,
    });
    await seeder.connect();
    const webDatabases: Database[] = [];
    const openDatabase = () => {
      const database = createDatabase(localWebDatabaseUrl, { runtime: "web" });
      webDatabases.push(database);
      return database;
    };
    try {
      batchSeeded = true;
      const people = await seedBatchRun(
        seeder,
        memberId,
        authUserId,
        batchSize * 3,
      );
      const slice = (scenario: number) =>
        Array.from({ length: batchSize }, (_, index) => {
          const at = scenario * batchSize + index;
          return {
            candidacyId: people.candidacies[at] ?? "",
            profileSnapshotId: people.profiles[at] ?? "",
            resultId: people.results[at] ?? "",
            ...{ key: randomUUID(), ordinal: index + 1 },
          };
        });
      await owner.query("begin isolation level repeatable read read only");
      await owner.query("set local role provena_migrator");
      const lockVersions = await owner.query<{ id: string; lock: string }>(
        "select id::text, lock_version::text as lock from app.candidacies where id = any($1::uuid[])",
        [people.candidacies],
      );
      await owner.query("commit");
      const lockOf = new Map(
        lockVersions.rows.map((row) => [row.id, row.lock]),
      );

      const proposeBatch = async (
        items: ReturnType<typeof slice>,
      ): Promise<{ id: string; sha: string }> => {
        const callId = randomUUID();
        const begunCall = await first.query<Outcome>(
          `select outcome from private.begin_agent_tool_call(
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::text,
             'sourcing_propose_decisions', 1, 'candidate_decision', 'none', '{}'::jsonb)`,
          [
            memberId,
            authUserId,
            turn.turn_id,
            turn.runner_token,
            callId,
            `call-${callId}`,
          ],
        );
        assert.equal(begunCall.rows[0]?.outcome, "begun");
        const payload = {
          conversationId: turn.conversation_id,
          decision: "reject",
          itemCount: items.length,
          items: items.map((item) => ({
            band: "near_miss",
            candidacyId: item.candidacyId,
            expectedLockVersion: lockOf.get(item.candidacyId) ?? "0",
            expectedReviewDisposition: "pending",
            key: item.key,
            ordinal: item.ordinal,
            profileSnapshotId: item.profileSnapshotId,
            resultId: item.resultId,
            strategyVersionId: people.strategy,
          })),
          reason: {
            catalogVersion: 1,
            code: "wrong_industry",
            kind: "standard",
          },
          roleId: people.role,
          runId: people.run,
          toolCallId: callId,
          turnId: turn.turn_id,
        };
        const created = await first.query<
          Outcome & { proposal_id: string; proposal_sha256: string }
        >(
          `select outcome, proposal_id, proposal_sha256
           from private.create_agent_proposed_action(
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'candidate_decision',
             $6::jsonb, '{}'::jsonb, '[]'::jsonb)`,
          [
            memberId,
            authUserId,
            turn.turn_id,
            turn.runner_token,
            callId,
            JSON.stringify(payload),
          ],
        );
        const proposal = created.rows[0];
        assert.ok(proposal && proposal.outcome === "created");
        const settledCall = await first.query<Outcome>(
          `select outcome from private.settle_agent_tool_call(
             $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'proposed', null,
             'candidate_decision_proposal',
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
        assert.equal(settledCall.rows[0]?.outcome, "settled");
        return { id: proposal.proposal_id, sha: proposal.proposal_sha256 };
      };

      const click = (
        database: Database,
        proposal: { id: string; sha: string },
        confirmKey: string,
        excludedItemKeys: readonly string[] = [],
        ports: ProposalExecutorPorts = database,
      ): Promise<ExecuteProposedActionResult> =>
        executeProposedAction(
          {
            auditContext: database,
            card: database,
            confirmation: database,
            ports,
          },
          {
            actor: { actorAuthUserId: authUserId, actorMemberId: memberId },
            confirmKey,
            correlationId: randomUUID(),
            excludedItemKeys,
            expectedPayloadSha256: proposal.sha,
            openGates: [],
            proposalId: proposal.id,
          },
        );

      const readBatch = async (
        proposal: { id: string },
        items: ReturnType<typeof slice>,
      ) => {
        await owner.query("begin isolation level repeatable read read only");
        await owner.query("set local role provena_migrator");
        const decided = await owner.query<{
          context: Record<string, unknown>;
          result_id: string;
        }>(
          `select sourcing_run_result_id::text as result_id, decision_context_json as context
           from app.review_actions
           where sourcing_run_result_id = any($1::uuid[]) and action = 'reject'`,
          [items.map((item) => item.resultId)],
        );
        const audit = await owner.query<{ count: number }>(
          `select count(*)::integer as count from app.audit_events
           where action = 'candidate_review.rejected'
             and agent_proposed_action_id = $1::uuid and member_id = $2::uuid`,
          [proposal.id, memberId],
        );
        const settled = await owner.query<{
          outcome_code: string | null;
          result_json: unknown;
          status: string;
        }>(
          "select status, outcome_code, result_json from app.agent_proposed_actions where id = $1::uuid",
          [proposal.id],
        );
        await owner.query("commit");
        return {
          audit: audit.rows[0]?.count ?? -1,
          decided: decided.rows,
          settled: settled.rows[0],
        };
      };

      // One click decides forty-nine of fifty and times the whole batch.
      const alone = slice(0);
      const aloneProposal = await proposeBatch(alone);
      const removed = alone[0]!;
      const aloneKey = randomUUID();
      const started = performance.now();
      const confirmed = await click(openDatabase(), aloneProposal, aloneKey, [
        removed.key,
      ]);
      const elapsed = performance.now() - started;
      console.log(
        `Agent batch of ${String(batchSize - 1)} decisions confirmed in ${String(Math.round(elapsed))} ms.`,
      );
      assert.equal(confirmed.outcome, "executed", "The batch is executed.");
      assert.ok(
        elapsed < batchBudgetMilliseconds,
        `The batch took ${String(Math.round(elapsed))} ms, more than the ${String(batchBudgetMilliseconds)} ms budget inside the 60 second lease.`,
      );
      const aloneState = await readBatch(aloneProposal, alone);
      assert.equal(aloneState.decided.length, batchSize - 1);
      assert.ok(
        !aloneState.decided.some((row) => row.result_id === removed.resultId),
        "The removed person is not decided.",
      );
      assert.equal(
        aloneState.audit,
        batchSize - 1,
        "Every decision is stamped with the proposal.",
      );
      assert.ok(
        aloneState.decided.every(
          (row) =>
            row.context.view === "agent_batch" &&
            row.context.source === "agent_proposal" &&
            row.context.proposedActionId === aloneProposal.id &&
            row.context.conversationId === turn.conversation_id,
        ),
        "Every decision carries the version 5 agent batch context.",
      );
      assert.equal(aloneState.settled?.status, "executed");
      assert.equal(
        aloneState.settled?.outcome_code,
        "candidate_decisions_executed",
      );
      const written = candidateDecisionBatchResultSchema.parse(
        aloneState.settled?.result_json,
      );
      assert.deepEqual(written.counts, {
        blocked: 0,
        changed: 0,
        decided: batchSize - 1,
        failed: 0,
        suppressed: 0,
        superseded: 0,
      });
      const again = await click(openDatabase(), aloneProposal, aloneKey, [
        removed.key,
      ]);
      assert.ok(
        again.outcome === "replayed" || again.outcome === "already_settled",
        "The same click again replays.",
      );
      assert.equal(
        (await readBatch(aloneProposal, alone)).decided.length,
        batchSize - 1,
        "A repeated click decides nobody again.",
      );

      // A crash after twenty decisions: the takeover replays them and decides the rest.
      const crashedItems = slice(1);
      const crashedProposal = await proposeBatch(crashedItems);
      const crashing = openDatabase();
      let crashedCalls = 0;
      // The adapter is a frozen object, so the crashing copy is built beside it.
      const crashedPorts: Database = {
        ...crashing,
        rejectReviewedCandidate: async (
          command: Parameters<Database["rejectReviewedCandidate"]>[0],
        ) => {
          crashedCalls += 1;
          if (crashedCalls === 21) throw new Error("synthetic crash");
          return crashing.rejectReviewedCandidate(command);
        },
      };
      const crashedKey = randomUUID();
      assert.equal(
        (await click(crashing, crashedProposal, crashedKey, [], crashedPorts))
          .outcome,
        "unavailable",
        "A door that throws settles nothing.",
      );
      assert.equal(
        (await readBatch(crashedProposal, crashedItems)).decided.length,
        20,
        "The twenty people before the crash are decided.",
      );
      await lapseLease(crashedProposal);
      const takeover = await click(
        openDatabase(),
        crashedProposal,
        randomUUID(),
      );
      assert.equal(
        takeover.outcome,
        "executed",
        "The takeover finishes the batch.",
      );
      const takenOver = await readBatch(crashedProposal, crashedItems);
      assert.equal(
        takenOver.decided.length,
        batchSize,
        "Everyone is decided exactly once.",
      );
      assert.equal(
        new Set(takenOver.decided.map((row) => row.result_id)).size,
        batchSize,
      );
      assert.equal(
        takenOver.audit,
        batchSize,
        "No decision was stamped twice.",
      );
      assert.equal(takenOver.settled?.status, "executed");

      // Two clicks at once with two keys: one executes, the other waits.
      const racedItems = slice(2);
      const racedProposal = await proposeBatch(racedItems);
      const raced = await Promise.all([
        click(openDatabase(), racedProposal, randomUUID()),
        click(openDatabase(), racedProposal, randomUUID()),
      ]);
      assert.deepEqual(
        raced
          .map((result: ExecuteProposedActionResult) => result.outcome)
          .toSorted(),
        ["executed", "in_progress"],
        "Exactly one of two simultaneous clicks executes the batch.",
      );
      const racedState = await readBatch(racedProposal, racedItems);
      assert.equal(racedState.decided.length, batchSize);
      assert.equal(racedState.audit, batchSize);
    } finally {
      await Promise.all(
        webDatabases.map((database) => database.close().catch(() => undefined)),
      );
      await seeder.end().catch(() => undefined);
    }

    console.log("Agent proposal concurrency passed.");
  } finally {
    const everyone = [first, second, ...crowd];
    for (const connection of everyone) {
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
        // Audit rows point at the turn, the tool calls and the proposals.
        await owner.query(
          "delete from app.audit_events where member_id = $1::uuid",
          [memberId],
        );
        const turns = await owner.query<{ ai_run_id: string }>(
          "select ai_run_id from app.agent_turns where requested_by_member_id = $1::uuid",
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
        if (batchSeeded) {
          // The batch run's Company, Role and decisions name the Member, so it
          // is revoked rather than deleted, as the review race lane leaves its
          // Members. The next lane's setup resets the stack.
          await owner.query(
            "update app.members set status = 'revoked', revoked_at = pg_catalog.clock_timestamp() where id = $1::uuid",
            [memberId],
          );
        } else {
          await owner.query("delete from app.members where id = $1::uuid", [
            memberId,
          ]);
        }
        if (promptInserted && promptVersionId !== null) {
          await owner.query(
            "update app.ai_prompt_versions set retired_at = pg_catalog.clock_timestamp() where id = $1::uuid",
            [promptVersionId],
          );
        }
        await owner.query("commit");
        if (!batchSeeded) {
          await owner.query("delete from auth.users where id = $1::uuid", [
            authUserId,
          ]);
        }
      } catch {
        cleanupFailed = true;
        await owner.query("rollback").catch(() => undefined);
        console.error("Agent proposal concurrency cleanup failed.");
      }
    }
    for (const connection of [...everyone, owner])
      await connection.end().catch(() => undefined);
    if (cleanupFailed) process.exitCode = 1;
  }
}

/** The class of an unexpected failure and a database's SQLSTATE, never its message, which can quote data. */
function failureKind(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const code =
    "code" in error && typeof error.code === "string" ? ` ${error.code}` : "";
  return `${error.constructor.name}${code}`;
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  if (!parseAgentProposalConcurrencyArguments(process.argv.slice(2))) {
    console.error(
      "Usage: pnpm test:agent-proposal-concurrency (requires --confirm-disposable-local and --database-port=54322)",
    );
    process.exitCode = 2;
  } else {
    verifyAgentProposalConcurrency().catch((error: unknown) => {
      // Only the lane's own assertions are echoed; a database error may quote data.
      console.error(
        error instanceof assert.AssertionError ||
          (error instanceof Error && error.message.startsWith("The "))
          ? `Agent proposal concurrency failed: ${error.message}`
          : `Agent proposal concurrency failed (${failureKind(error)}).`,
      );
      process.exitCode = 1;
    });
  }
}
