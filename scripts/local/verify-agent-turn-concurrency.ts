import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";

export function parseAgentTurnConcurrencyArguments(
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

interface RequestRow {
  readonly outcome: string;
  readonly conversation_id: string | null;
  readonly turn_id: string | null;
  readonly runner_token: string | null;
}

const requestSql = `select outcome, conversation_id, turn_id, runner_token
  from private.request_agent_turn(
    $1::uuid, $2::uuid, $3::uuid, $4::text, null::uuid, null::uuid,
    $5::uuid, null::uuid, $6::uuid)`;

function localClient(name: string): Client {
  return new Client({
    application_name: `provena_agent_turn_${name}`,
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
  throw new Error("The agent turn contender did not block on the winner.");
}

async function openWebTransaction(connection: Client): Promise<void> {
  await connection.query("begin");
  await connection.query("set local role provena_web");
}

/**
 * Two real sessions race the doors that make the turn limits true. Each case
 * holds the first transaction open, starts the second call without awaiting it,
 * proves with pg_blocking_pids that the second is queued behind the first, then
 * releases the first and checks what the second sees.
 */
export async function verifyAgentTurnConcurrency(
  connect: ClientFactory = localClient,
): Promise<void> {
  const owner = connect("owner");
  const first = connect("first");
  const second = connect("second");
  const authUserId = randomUUID();
  const memberId = randomUUID();
  let promptVersionId: string | null = null;
  let promptInserted = false;
  let fixtureStarted = false;

  const request = (
    connection: Client,
    conversationId: string | null,
    text: string,
    key: string,
  ) =>
    connection.query<RequestRow>(requestSql, [
      memberId,
      authUserId,
      conversationId,
      text,
      key,
      randomUUID(),
    ]);

  const settled = async (
    connection: Client,
    conversationId: string | null,
    text: string,
    key: string,
  ): Promise<RequestRow> => {
    await openWebTransaction(connection);
    const result = await request(connection, conversationId, text, key);
    await connection.query("commit");
    const row = result.rows[0];
    assert.ok(row, "A request row is required.");
    return row;
  };

  try {
    await Promise.all([owner.connect(), first.connect(), second.connect()]);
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
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Agent Turn Member','active')",
      [memberId, authUserId, `agent-turn-${memberId}@example.test`],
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
           'synthetic-model', 'Synthetic agent concurrency prompt',
           '{"type":"object"}'::jsonb, 'sha256:synthetic-agent-concurrency'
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

    const secondPid = await backendPid(second);
    const firstPid = await backendPid(first);

    // The conversation the first race runs on: started, then stopped, so it is free.
    const seed = await settled(first, null, "Race conversation", randomUUID());
    assert.equal(seed.outcome, "started");
    assert.ok(seed.turn_id && seed.conversation_id);
    await openWebTransaction(first);
    const stopSeed = await first.query<{ outcome: string }>(
      "select outcome from private.stop_agent_turn($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
      [memberId, authUserId, seed.turn_id, randomUUID()],
    );
    assert.equal(stopSeed.rows[0]?.outcome, "stopped");
    await first.query("commit");

    // (a) Two requests in one conversation: one starts, the other waits and is refused.
    await openWebTransaction(first);
    const winnerA = await request(
      first,
      seed.conversation_id,
      "First of two",
      randomUUID(),
    );
    assert.equal(winnerA.rows[0]?.outcome, "started");
    await openWebTransaction(second);
    const loserA = request(
      second,
      seed.conversation_id,
      "Second of two",
      randomUUID(),
    ).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    try {
      await requireBlockedBy(owner, secondPid, firstPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await loserA;
      await second.query("rollback");
      throw error;
    }
    const resolvedA = await loserA;
    if ("error" in resolvedA)
      throw new Error("The second request in one conversation failed.");
    assert.equal(resolvedA.result.rows[0]?.outcome, "turn_in_progress");
    await second.query("commit");

    // (b) The same idempotency key from both sessions starts exactly one turn.
    const sharedKey = randomUUID();
    await openWebTransaction(first);
    const winnerB = await request(first, null, "Same key", sharedKey);
    assert.equal(winnerB.rows[0]?.outcome, "started");
    await openWebTransaction(second);
    const loserB = request(second, null, "Same key", sharedKey).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    try {
      await requireBlockedBy(owner, secondPid, firstPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await loserB;
      await second.query("rollback");
      throw error;
    }
    const resolvedB = await loserB;
    if ("error" in resolvedB) throw new Error("The replayed request failed.");
    const replay = resolvedB.result.rows[0];
    assert.ok(replay);
    assert.equal(replay.outcome, "replayed");
    assert.equal(replay.runner_token, null);
    assert.equal(replay.turn_id, winnerB.rows[0]?.turn_id);
    await second.query("commit");

    // (c) With two running turns, two requests in different conversations:
    // only the Member lock makes the third start and the fourth refuse.
    await openWebTransaction(first);
    const winnerC = await request(first, null, "Third running", randomUUID());
    assert.equal(winnerC.rows[0]?.outcome, "started");
    await openWebTransaction(second);
    const loserC = request(second, null, "Fourth running", randomUUID()).then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    try {
      await requireBlockedBy(owner, secondPid, firstPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await loserC;
      await second.query("rollback");
      throw error;
    }
    const resolvedC = await loserC;
    if ("error" in resolvedC)
      throw new Error("The fourth running request failed.");
    assert.equal(resolvedC.result.rows[0]?.outcome, "member_turn_limit");
    await second.query("commit");

    // (d) A Stop that commits first leaves a waiting step write stale.
    const running = winnerC.rows[0];
    assert.ok(running?.turn_id && running.runner_token);
    await openWebTransaction(first);
    const stop = await first.query<{ outcome: string }>(
      "select outcome from private.stop_agent_turn($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
      [memberId, authUserId, running.turn_id, randomUUID()],
    );
    assert.equal(stop.rows[0]?.outcome, "stopped");
    await openWebTransaction(second);
    const step = second
      .query<{ outcome: string }>(
        `select outcome from private.record_agent_turn_step(
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, 0, 'late text', null, null,
           1, 1, null, false)`,
        [memberId, authUserId, running.turn_id, running.runner_token],
      )
      .then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
    try {
      await requireBlockedBy(owner, secondPid, firstPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await step;
      await second.query("rollback");
      throw error;
    }
    const resolvedStep = await step;
    if ("error" in resolvedStep) throw new Error("The waiting step failed.");
    assert.equal(resolvedStep.result.rows[0]?.outcome, "stale");
    await second.query("commit");

    // (e) A Stop that commits first leaves a waiting write that was made under
    // the turn's audit context aborted, and nothing it changed persists. The
    // stamp reads the turn without a lock, so this holds because the write
    // queues behind the Stop on the conversation, not because of a lock of its
    // own; a write that committed before the Stop keeps its attribution.
    const contextual = winnerB.rows[0];
    assert.ok(contextual?.turn_id && contextual.runner_token);
    assert.ok(contextual.conversation_id);
    const toolCallId = randomUUID();
    await openWebTransaction(second);
    const begunCall = await second.query<{ outcome: string }>(
      `select outcome from private.begin_agent_tool_call(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'call-stop-race',
         'conversation_rename', 1, 'internal_edit', 'none', '{}'::jsonb)`,
      [
        memberId,
        authUserId,
        contextual.turn_id,
        contextual.runner_token,
        toolCallId,
      ],
    );
    assert.equal(begunCall.rows[0]?.outcome, "begun");
    await second.query("commit");

    await openWebTransaction(first);
    const stopContextual = await first.query<{ outcome: string }>(
      "select outcome from private.stop_agent_turn($1::uuid,$2::uuid,$3::uuid,$4::uuid)",
      [memberId, authUserId, contextual.turn_id, randomUUID()],
    );
    assert.equal(stopContextual.rows[0]?.outcome, "stopped");
    await openWebTransaction(second);
    await second.query(
      "select pg_catalog.set_config('provena.agent_context', $1::text, true)",
      [
        JSON.stringify({
          kind: "turn",
          runnerToken: contextual.runner_token,
          toolCallId,
          turnId: contextual.turn_id,
          v: 1,
        }),
      ],
    );
    const lateWrite = second
      .query<{ outcome: string }>(
        `select outcome from private.rename_agent_conversation(
           $1::uuid, $2::uuid, $3::uuid, 0, 'Written after the stop', 'agent', $4::uuid)`,
        [memberId, authUserId, contextual.conversation_id, randomUUID()],
      )
      .then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
    try {
      await requireBlockedBy(owner, secondPid, firstPid);
      await first.query("commit");
    } catch (error) {
      await first.query("rollback");
      await lateWrite;
      await second.query("rollback");
      throw error;
    }
    const resolvedWrite = await lateWrite;
    assert.ok(
      "error" in resolvedWrite &&
        typeof resolvedWrite.error === "object" &&
        resolvedWrite.error !== null &&
        "code" in resolvedWrite.error &&
        resolvedWrite.error.code === "42501",
      "The write under a stopped turn's context must be refused.",
    );
    await second.query("rollback");

    await owner.query("begin isolation level repeatable read read only");
    await owner.query("set local role provena_migrator");
    const lateState = await owner.query<{
      renamed: number;
      title: string | null;
    }>(
      `select
         (select title from app.agent_conversations where id = $1::uuid) as title,
         (select count(*)::integer from app.audit_events
           where resource_id = $1::uuid and action = 'agent.conversation_renamed') as renamed`,
      [contextual.conversation_id],
    );
    await owner.query("commit");
    assert.deepEqual(lateState.rows[0], { renamed: 0, title: null });

    await owner.query("begin isolation level repeatable read read only");
    await owner.query("set local role provena_migrator");
    const state = await owner.query<{
      cancelled: boolean;
      assistant_messages: number;
      running_turns: number;
      turns: number;
    }>(
      `select
         (select status = 'cancelled' from app.agent_turns where id = $1::uuid) as cancelled,
         (select count(*)::integer from app.agent_messages
           where turn_id = $1::uuid and author = 'assistant') as assistant_messages,
         (select count(*)::integer from app.agent_turns
           where requested_by_member_id = $2::uuid and status = 'running') as running_turns,
         (select count(*)::integer from app.agent_turns
           where requested_by_member_id = $2::uuid) as turns`,
      [running.turn_id, memberId],
    );
    await owner.query("commit");
    assert.deepEqual(state.rows[0], {
      cancelled: true,
      assistant_messages: 0,
      running_turns: 1,
      turns: 4,
    });
    console.log("Agent turn concurrency passed.");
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
        // Audit rows point at the turns and tool calls, so they go first.
        await owner.query(
          "delete from app.audit_events where member_id = $1::uuid",
          [memberId],
        );
        const turns = await owner.query<{ ai_run_id: string }>(
          "select ai_run_id from app.agent_turns where requested_by_member_id = $1::uuid",
          [memberId],
        );
        await owner.query(
          "delete from app.agent_tool_calls where conversation_id in (select id from app.agent_conversations where owner_member_id = $1::uuid)",
          [memberId],
        );
        await owner.query(
          "delete from app.agent_messages where conversation_id in (select id from app.agent_conversations where owner_member_id = $1::uuid)",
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
        console.error("Agent turn concurrency cleanup failed.");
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
  if (!parseAgentTurnConcurrencyArguments(process.argv.slice(2))) {
    console.error(
      "Usage: pnpm test:agent-turn-concurrency (requires --confirm-disposable-local and --database-port=54322)",
    );
    process.exitCode = 2;
  } else {
    verifyAgentTurnConcurrency().catch((error: unknown) => {
      // Only the lane's own assertions are echoed; a database error may quote data.
      console.error(
        error instanceof assert.AssertionError ||
          (error instanceof Error && error.message.startsWith("The "))
          ? `Agent turn concurrency failed: ${error.message}`
          : "Agent turn concurrency failed.",
      );
      process.exitCode = 1;
    });
  }
}
