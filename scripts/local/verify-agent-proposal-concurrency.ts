import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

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
        console.error("Agent proposal concurrency cleanup failed.");
      }
    }
    for (const connection of [...everyone, owner])
      await connection.end().catch(() => undefined);
    if (cleanupFailed) process.exitCode = 1;
  }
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
          : "Agent proposal concurrency failed.",
      );
      process.exitCode = 1;
    });
  }
}
