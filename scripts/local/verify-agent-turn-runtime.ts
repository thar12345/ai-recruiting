import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { Client } from "pg";

import {
  agentToolCatalogue,
  createAgentTurnToolbox,
  type RuntimeGate,
} from "../../packages/agent-tools/src/index.ts";
import {
  createAgentProposedAction,
  requestAgentTurn,
  runAgentTurn,
  type AgentTurnReport,
  type AgentTurnSink,
} from "../../packages/application/src/index.ts";
import {
  createDatabase,
  type Database,
} from "../../packages/database/src/client.ts";
import { emptySourcingBrief } from "../../packages/contracts/src/index.ts";
import {
  aiRunCostMinor,
  priceModelUsage,
} from "../../packages/domain/src/index.ts";
import {
  FakeAgentModel,
  FakeJobDescriptionResolver,
  FakeToolCompanyLookup,
  syntheticModelUsage,
  assertNoPersonalData,
  syntheticPersonalData,
  type FakeAgentStep,
} from "../../packages/testkit/src/index.ts";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { localWebDatabaseUrl } from "./environment.js";

export function parseAgentTurnRuntimeArguments(
  args: readonly string[],
): boolean {
  return (
    args.length === 2 &&
    new Set(args).size === 2 &&
    args.includes("--confirm-disposable-local") &&
    args.includes("--database-port=54322")
  );
}

export type AgentTurnRuntimeTargets = Readonly<{
  /** Seeds and reads fixtures; the disposable local owner connection. */
  ownerUrl: string;
  /** What the web app connects as: the real repository is built on it. */
  webUrl: string;
}>;

const rolesListCall = {
  input: { companyId: null, status: null },
  toolName: "roles_list",
} as const;

export function agentTurnRuntimeSearchInput(roleId: string) {
  const input = {
    compensationOverride: null,
    preferences: ["Has led a team of ten."],
    prompt: [
      {
        source: "member",
        text: "Synthetic engineers for the runtime lane.",
      },
    ],
    roleId,
    variants: [
      {
        numResults: 20,
        query: "synthetic engineers for the runtime lane",
      },
    ],
  };
  const tool = agentToolCatalogue.find(
    (candidate) => candidate.name === "sourcing_propose_search",
  );
  assert.ok(tool);
  tool.input.parse(input);
  return input;
}

type TurnRow = Readonly<{
  error_code: string | null;
  id: string;
  sequence: number;
  status: string;
  step_count: number;
  tool_call_count: number;
}>;

/**
 * Drives the real turn runner against the real web repository and the real
 * read tools over a scripted model, on a disposable local database. It proves
 * what the unit tests can only fake: that every step, tool call and refusal
 * lands in the fenced doors the way the runner expects. No provider is called.
 */
export async function verifyAgentTurnRuntime(
  targets: AgentTurnRuntimeTargets = {
    ownerUrl: resolveLocalDatabaseConnectionUrl(),
    webUrl: localWebDatabaseUrl,
  },
): Promise<void> {
  const owner = new Client({
    application_name: "provena_agent_turn_runtime_owner",
    connectionString: targets.ownerUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 15_000,
  });
  const authUserId = randomUUID();
  const memberId = randomUUID();
  const companyId = randomUUID();
  const roleId = randomUUID();
  const canaryRoleId = randomUUID();
  const roleTitle = "Synthetic Runtime Role";
  let promptVersionId: string | null = null;
  let promptInserted = false;
  let fixtureStarted = false;
  let database: Database | null = null;

  const read = async <T extends Record<string, unknown>>(
    sql: string,
    values: readonly unknown[] = [],
  ): Promise<T[]> => {
    await owner.query("begin");
    try {
      await owner.query("set local role provena_migrator");
      const result = await owner.query<T>(sql, [...values]);
      return result.rows;
    } finally {
      await owner.query("rollback");
    }
  };
  const turnRow = async (turnId: string): Promise<TurnRow> => {
    const rows = await read<TurnRow>(
      `select id, sequence, status, error_code, step_count, tool_call_count
         from app.agent_turns where id = $1::uuid`,
      [turnId],
    );
    const row = rows[0];
    assert.ok(row, "The turn row is required.");
    return row;
  };

  const start = async (
    conversationId: string | null,
    message: string | null,
    retryOfTurnId: string | null = null,
    focus: Readonly<{ companyId: string; roleId: string | null }> | null = null,
  ) => {
    assert.ok(database !== null);
    const started = await requestAgentTurn(database, {
      actorAuthUserId: authUserId,
      actorMemberId: memberId,
      conversationId,
      correlationId: randomUUID(),
      focusCompanyId: focus?.companyId ?? null,
      focusRoleId: focus?.roleId ?? null,
      idempotencyKey: randomUUID(),
      messageText: message,
      retryOfTurnId,
    });
    assert.equal(started.outcome, "started", "The request must start a turn.");
    if (started.outcome !== "started") throw new Error("not started");
    return started;
  };

  const run = (
    started: Awaited<ReturnType<typeof start>>,
    script: readonly FakeAgentStep[],
    sink: AgentTurnSink = silentSink,
    openGates: readonly RuntimeGate[] = [],
  ): { model: FakeAgentModel; report: Promise<AgentTurnReport> } => {
    assert.ok(database !== null);
    const db = database;
    const model = new FakeAgentModel(script);
    const toolbox = createAgentTurnToolbox({
      auditContext: db,
      catalogue: agentToolCatalogue,
      createContext: ({ fence, focus }) => ({
        actor: { actorAuthUserId: authUserId, actorMemberId: memberId },
        agent: {
          conversationId: started.conversationId,
          toolCallId: fence.toolCallId,
          turnId: fence.turnId,
        },
        correlationId: randomUUID(),
        idempotencyKey: fence.toolCallId,
        // This lane only pastes text, so no link is ever read.
        jobDescriptions: new FakeJobDescriptionResolver(),
        memberMessage: null,
        now: () => new Date(),
        ports: db,
        // No gate is open in this lane, so no lookup is offered or reaches a provider.
        providers: {
          companyLookup: new FakeToolCompanyLookup({
            code: "unavailable",
            outcome: "failed",
          }),
        },
        proposals: {
          create: (proposal) =>
            createAgentProposedAction(db, {
              actorAuthUserId: authUserId,
              actorMemberId: memberId,
              bindingsJson: proposal.bindings,
              displayJson: proposal.display,
              payloadJson: proposal.payload,
              runnerToken: fence.runnerToken,
              tier: proposal.tier,
              toolCallId: fence.toolCallId,
              turnId: fence.turnId,
            }),
        },
        scope: focus,
      }),
      openGates,
    });
    const report = runAgentTurn(
      {
        clock: { nowMs: () => Date.now() },
        doors: db,
        model,
        newId: randomUUID,
        sink,
        toolbox,
      },
      {
        actor: { actorAuthUserId: authUserId, actorMemberId: memberId },
        conversationId: started.conversationId,
        correlationId: randomUUID(),
        prompt: {
          model: started.prompt.model,
          reasoningEffort: started.prompt.reasoningEffort,
          template: started.prompt.template,
        },
        runnerToken: started.runnerToken,
        turnId: started.turnId,
      },
    );
    return { model, report };
  };

  try {
    await owner.connect();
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
      "insert into app.members(id,auth_user_id,email,display_name,status) values($1::uuid,$2::uuid,$3,'Synthetic Runtime Member','active')",
      [memberId, authUserId, `agent-runtime-${memberId}@example.test`],
    );
    await owner.query(
      "insert into app.companies(id,name,slug,time_zone,created_by_member_id) values($1::uuid,'Synthetic Runtime Company',$2,'UTC',$3::uuid)",
      [companyId, `agent-runtime-${companyId}`, memberId],
    );
    await owner.query(
      "insert into app.roles(id,company_id,title,status,time_zone,created_by_member_id) values($1::uuid,$2::uuid,$3,'active','UTC',$4::uuid),($5::uuid,$2::uuid,$6,'active','UTC',$4::uuid)",
      [
        roleId,
        companyId,
        roleTitle,
        memberId,
        canaryRoleId,
        syntheticPersonalData.messageBody,
      ],
    );
    const active = await owner.query<{ id: string }>(
      `select id from app.ai_prompt_versions
       where capability = 'agent_chat_turn'
         and activated_at is not null and retired_at is null`,
    );
    promptVersionId = active.rows[0]?.id ?? null;
    if (promptVersionId === null) {
      // The reviewed v1 row is seeded inactive, so the lane brings its own.
      promptVersionId = randomUUID();
      promptInserted = true;
      await owner.query(
        `insert into app.ai_prompt_versions(
           id, capability, version_number, provider, model_default,
           prompt_template, output_schema_json, schema_hash)
         select $1::uuid, 'agent_chat_turn',
           coalesce(max(version_number), 0) + 1, 'synthetic-provider',
           'gpt-6-sol', 'Synthetic agent runtime prompt',
           '{"type":"string"}'::jsonb, 'sha256:synthetic-agent-runtime'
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

    database = createDatabase(targets.webUrl, { runtime: "web" });

    // 1. A normal turn: a real read tool, then an answer. -----------------------
    {
      const started = await start(null, "Which roles do I have?");
      const { model, report } = run(started, [
        { toolCalls: [rolesListCall] },
        { text: ["You have ", "a role."] },
      ]);
      const finished = await report;
      assert.equal(finished.outcome, "succeeded", "normal turn outcome");
      assert.deepEqual(
        [finished.steps, finished.toolCalls],
        [2, 1],
        "normal turn counts",
      );
      assert.deepEqual(
        model.calls.map((call) => call.toolChoice),
        ["auto", "auto"],
      );
      const turn = await turnRow(started.turnId);
      assert.deepEqual(
        [turn.status, turn.step_count, turn.tool_call_count],
        ["succeeded", 2, 1],
      );
      const messages = await read<{ author: string; text: string }>(
        "select author, text from app.agent_messages where turn_id = $1::uuid order by ordinal",
        [started.turnId],
      );
      assert.deepEqual(
        messages.map((message) => message.author),
        ["member", "assistant", "assistant"],
      );
      assert.equal(messages[2]?.text, "You have a role.");
      const tools = await read<{
        model_result_json: unknown;
        result_json: { status?: string; data?: unknown };
        result_kind: string;
        status: string;
        tool_name: string;
      }>(
        `select tool_name, status, result_kind, result_json, model_result_json
           from app.agent_tool_calls where turn_id = $1::uuid`,
        [started.turnId],
      );
      assert.equal(tools.length, 1);
      assert.deepEqual(
        [tools[0]?.tool_name, tools[0]?.status, tools[0]?.result_kind],
        ["roles_list", "ok", "role_list"],
      );
      assert.equal(tools[0]?.result_json.status, "ok");
      assert.ok(JSON.stringify(tools[0]?.result_json).includes(roleTitle));
      assert.notEqual(tools[0]?.model_result_json, null);
      const runs = await read<{ status: string }>(
        "select run.status::text as status from app.agent_turns as turn join app.ai_runs as run on run.id = turn.ai_run_id where turn.id = $1::uuid",
        [started.turnId],
      );
      assert.equal(runs[0]?.status, "succeeded");
      // Both steps reported the fake's default usage, so the turn's cost is
      // twice one priced step: exact micro-USD on the turn and the run, and
      // whole cents rounded up on the run. A model with no price records none.
      const stepCost = priceModelUsage(
        "openai",
        started.prompt.model,
        syntheticModelUsage(100, 20),
        new Date(),
      );
      const expectedMicro =
        stepCost.status === "calculated" ? stepCost.costMicroUsd * 2 : null;
      const costs = await read<Record<string, string | null>>(
        `select turn.cost_calculation_status as turn_status,
                turn.cost_micro_usd::text as turn_micro,
                run.cost_calculation_status as run_status,
                run.cost_micro_usd::text as run_micro,
                run.cost_minor::text as run_minor
           from app.agent_turns as turn
           join app.ai_runs as run on run.id = turn.ai_run_id
          where turn.id = $1::uuid`,
        [started.turnId],
      );
      const expectedStatus = expectedMicro === null ? "unpriced" : "calculated";
      assert.deepEqual(costs[0], {
        run_micro: expectedMicro === null ? null : String(expectedMicro),
        run_minor:
          expectedMicro === null ? "0" : String(aiRunCostMinor(expectedMicro)),
        run_status: expectedStatus,
        turn_micro: expectedMicro === null ? null : String(expectedMicro),
        turn_status: expectedStatus,
      });
    }

    // 2. A client that is gone still gets its turn finished and saved. ---------
    {
      const started = await start(null, "Answer even if nobody reads this");
      const { report } = run(started, [{ text: ["one ", "two ", "three"] }], {
        ...silentSink,
        finished: () => {
          throw new Error("reader gone");
        },
        stepFinished: () => {
          throw new Error("reader gone");
        },
        stepStarted: () => {
          throw new Error("reader gone");
        },
        textDelta: () => {
          throw new Error("reader gone");
        },
      });
      assert.equal((await report).outcome, "succeeded", "disconnect outcome");
      const turn = await turnRow(started.turnId);
      assert.equal(turn.status, "succeeded");
      const messages = await read<{ text: string }>(
        "select text from app.agent_messages where turn_id = $1::uuid and author = 'assistant'",
        [started.turnId],
      );
      assert.equal(messages[0]?.text, "one two three");
    }

    // 3. Stop aborts the model call within two seconds and cancels the turn. ---
    {
      const started = await start(null, "Write me a very long answer");
      const chunks = Array.from({ length: 12 }, (_, index) => `part ${index} `);
      const { model, report } = run(started, [
        { chunkDelayMs: 300, stall: true, text: chunks },
      ]);
      // Long enough for one checkpoint (every 1.5 s) to keep some text.
      await new Promise((resolve) => setTimeout(resolve, 2_400));
      assert.ok(database !== null);
      const stoppedAt = Date.now();
      const stop = await database.stopAgentTurn({
        actorAuthUserId: authUserId,
        actorMemberId: memberId,
        correlationId: randomUUID(),
        turnId: started.turnId,
      });
      assert.equal(stop.outcome, "stopped");
      const finished = await report;
      const elapsed = Date.now() - stoppedAt;
      assert.equal(finished.outcome, "cancelled", "stop outcome");
      assert.ok(
        elapsed <= 2_000,
        `The model call aborted after ${elapsed} ms.`,
      );
      assert.notEqual(model.abortedAfterMs, null);
      const turn = await turnRow(started.turnId);
      assert.equal(turn.status, "cancelled");
      const messages = await read<{ status: string; text: string }>(
        "select status, text from app.agent_messages where turn_id = $1::uuid and author = 'assistant'",
        [started.turnId],
      );
      assert.equal(messages[0]?.status, "cancelled");
      assert.ok(
        (messages[0]?.text.length ?? 0) > 0,
        "The partial text must be kept.",
      );
    }

    // 4. A crash leaves the turn to expire; a retry does not repeat the message.
    {
      const started = await start(null, "This runner will vanish");
      await owner.query("begin");
      await owner.query("set local role provena_migrator");
      await owner.query(
        "update app.agent_turns set lease_expires_at = pg_catalog.clock_timestamp() - interval '1 second' where id = $1::uuid",
        [started.turnId],
      );
      await owner.query("commit");
      const retried = await start(started.conversationId, null, started.turnId);
      const crashed = await turnRow(started.turnId);
      assert.equal(crashed.status, "interrupted", "the expired turn");
      assert.equal(retried.turnSequence, 2);
      const { report } = run(retried, [{ text: ["Recovered."] }]);
      assert.equal((await report).outcome, "succeeded", "retry outcome");
      const members = await read<{ count: string }>(
        "select pg_catalog.count(*)::text as count from app.agent_messages where conversation_id = $1::uuid and author = 'member'",
        [started.conversationId],
      );
      assert.equal(members[0]?.count, "1", "one Member message after a retry");
      // A late write from the vanished runner is refused as stale.
      const late = await database.recordAgentTurnStep({
        actorAuthUserId: authUserId,
        actorMemberId: memberId,
        assistantText: "late",
        cost: { status: "unknown" },
        displayJson: null,
        final: true,
        inputTokens: 1,
        outputTokens: 1,
        providerStateJson: null,
        runnerToken: started.runnerToken,
        stepIndex: 0,
        turnId: started.turnId,
      });
      assert.equal(late.outcome, "stale");
    }

    // 5. The step cap: eight model calls, the last one forced to answer. -------
    {
      const started = await start(null, "Keep calling tools");
      const { model, report } = run(started, [{ toolCalls: [rolesListCall] }]);
      const finished = await report;
      assert.equal(finished.outcome, "failed", "step cap outcome");
      assert.equal(finished.errorCode, "model_output_invalid");
      assert.equal(model.calls.length, 8, "eight model calls and no ninth");
      assert.equal(model.calls[7]?.toolChoice, "none");
      assert.ok(
        model.calls.slice(0, 7).every((call) => call.toolChoice === "auto"),
      );
      const turn = await turnRow(started.turnId);
      assert.deepEqual(
        [turn.status, turn.error_code, turn.step_count, turn.tool_call_count],
        ["failed", "model_output_invalid", 8, 7],
      );
    }

    // 6. Personal data stays in its tables. ------------------------------------
    {
      const captured: string[] = [];
      const stdout = process.stdout.write.bind(process.stdout);
      const stderr = process.stderr.write.bind(process.stderr);
      const capture =
        (original: typeof process.stdout.write) =>
        (chunk: string | Uint8Array, ...rest: never[]): boolean => {
          captured.push(
            typeof chunk === "string" ? chunk : Buffer.from(chunk).toString(),
          );
          return original(chunk, ...rest);
        };
      process.stdout.write = capture(stdout) as typeof process.stdout.write;
      process.stderr.write = capture(stderr) as typeof process.stderr.write;
      let finishedTurn: AgentTurnReport;
      let turnId: string;
      try {
        const started = await start(
          null,
          `Find ${syntheticPersonalData.emailAddress} (${syntheticPersonalData.phoneNumber}) ${syntheticPersonalData.linkedInUrl}`,
        );
        turnId = started.turnId;
        finishedTurn = await run(started, [
          { toolCalls: [rolesListCall] },
          { fail: { errorCode: "provider_unavailable", retryable: true } },
        ]).report;
      } finally {
        process.stdout.write = stdout;
        process.stderr.write = stderr;
      }
      assert.equal(finishedTurn.errorCode, "provider_unavailable");
      assertNoPersonalData("captured runner output", captured);
      assertNoPersonalData("runner report", finishedTurn);
      const leaks = await read<{ outbox: string; audit: string }>(
        `select
           (select pg_catalog.count(*)::text from app.outbox_events as event_row
             where pg_catalog.to_jsonb(event_row)::text like '%' || $1 || '%'
                or pg_catalog.to_jsonb(event_row)::text like '%' || $2 || '%') as outbox,
           (select pg_catalog.count(*)::text from app.audit_events as audit
             where audit.member_id = $3::uuid
               and (audit.after_json::text like '%' || $1 || '%'
                 or audit.after_json::text like '%' || $2 || '%')) as audit`,
        [
          syntheticPersonalData.emailAddress,
          syntheticPersonalData.messageBody,
          memberId,
        ],
      );
      assert.deepEqual(
        [leaks[0]?.outbox, leaks[0]?.audit],
        ["0", "0"],
        "no outbox event or audit row carries the personal text",
      );
      const stored = await read<{ text: string }>(
        "select text from app.agent_messages where turn_id = $1::uuid and author = 'member'",
        [turnId],
      );
      assert.ok(
        stored[0]?.text.includes(syntheticPersonalData.emailAddress),
        "the Member's words are saved where they belong",
      );
      const tool = await read<{ result_json: unknown }>(
        "select result_json from app.agent_tool_calls where turn_id = $1::uuid",
        [turnId],
      );
      assert.ok(
        JSON.stringify(tool[0]?.result_json).includes(
          syntheticPersonalData.messageBody,
        ),
        "the tool result is saved with the Role it read",
      );
    }

    // 7. A write tool's audit row carries the turn and the tool call. ----------
    {
      const started = await start(null, "Focus on the synthetic Company");
      const { report } = run(started, [
        {
          toolCalls: [
            {
              input: { companyId, roleId: null },
              toolName: "focus_set",
            },
          ],
        },
        { text: ["Focused."] },
      ]);
      assert.equal((await report).outcome, "succeeded", "write turn outcome");
      const calls = await read<{ id: string; status: string }>(
        "select id, status from app.agent_tool_calls where turn_id = $1::uuid",
        [started.turnId],
      );
      assert.deepEqual(
        calls.map((call) => call.status),
        ["ok"],
        "the focus tool call settles ok",
      );
      const rows = await read<{
        action: string;
        actor_kind: string;
        agent_proposed_action_id: string | null;
        agent_tool_call_id: string | null;
        agent_turn_id: string | null;
        member_id: string | null;
      }>(
        `select action, actor_kind::text as actor_kind, member_id, agent_turn_id,
           agent_tool_call_id, agent_proposed_action_id
         from app.audit_events
         where resource_id = $1::uuid and action = 'agent.conversation_focus_set'`,
        [started.conversationId],
      );
      assert.deepEqual(
        rows.map((row) => [
          row.actor_kind,
          row.member_id,
          row.agent_turn_id,
          row.agent_tool_call_id,
          row.agent_proposed_action_id,
        ]),
        [["member", memberId, started.turnId, calls[0]?.id, null]],
        "the write tool's audit row carries the turn and the tool call",
      );
      const runnerRows = await read<{ count: string }>(
        `select pg_catalog.count(*)::text as count from app.audit_events
         where resource_id = $1::uuid and action = 'agent.turn_requested'
           and agent_turn_id is null and agent_tool_call_id is null`,
        [started.turnId],
      );
      assert.equal(
        runnerRows[0]?.count,
        "1",
        "the runner's own doors stay unattributed",
      );
    }

    // 8. A forged or stale context aborts the write. ----------------------------
    {
      assert.ok(database !== null);
      const db = database;
      const started = await start(null, "Rename under a forged context");
      const toolCallId = randomUUID();
      const begun = await db.beginAgentToolCall({
        actorAuthUserId: authUserId,
        actorMemberId: memberId,
        inputJson: {},
        personalData: "none",
        providerCallId: "forged-context",
        runnerToken: started.runnerToken,
        tier: "internal_edit",
        toolCallId,
        toolName: "conversation_rename",
        toolVersion: 1,
        turnId: started.turnId,
      });
      assert.equal(begun.outcome, "begun", "the tool call begins");
      const rename = async (title: string) => {
        const head = await db.loadAgentConversationHead({
          actorAuthUserId: authUserId,
          actorMemberId: memberId,
          conversationId: started.conversationId,
        });
        assert.equal(head.outcome, "loaded");
        if (head.outcome !== "loaded") throw new Error("not loaded");
        return db.renameAgentConversation({
          actorAuthUserId: authUserId,
          actorMemberId: memberId,
          conversationId: started.conversationId,
          correlationId: randomUUID(),
          expectedLockVersion: head.head.lockVersion,
          source: "agent",
          title,
        });
      };
      const state = async () =>
        read<{ renamed: string; title: string | null }>(
          `select conversation.title,
             (select pg_catalog.count(*)::text from app.audit_events as audit
              where audit.resource_id = conversation.id
                and audit.action = 'agent.conversation_renamed') as renamed
           from app.agent_conversations as conversation where conversation.id = $1::uuid`,
          [started.conversationId],
        );
      const context = {
        kind: "turn" as const,
        runnerToken: started.runnerToken,
        toolCallId,
        turnId: started.turnId,
      };
      const refusedMessage = "The runtime database is unavailable.";

      await assert.rejects(
        db.withAgentContext({ ...context, runnerToken: randomUUID() }, () =>
          rename("Forged token"),
        ),
        { message: refusedMessage },
      );
      assert.deepEqual(
        (await state()).map((row) => [row.title, row.renamed]),
        [[null, "0"]],
        "a forged token left no title and no audit row",
      );

      const renamed = await db.withAgentContext(context, () =>
        rename("Agent title"),
      );
      assert.equal(renamed.outcome, "renamed");
      const stamped = await read<{
        agent_tool_call_id: string | null;
        agent_turn_id: string | null;
      }>(
        `select agent_turn_id, agent_tool_call_id from app.audit_events
         where resource_id = $1::uuid and action = 'agent.conversation_renamed'`,
        [started.conversationId],
      );
      assert.deepEqual(
        stamped.map((row) => [row.agent_turn_id, row.agent_tool_call_id]),
        [[started.turnId, toolCallId]],
        "the valid context stamps the rename",
      );

      // The call settles, as after a timeout the runner gave up on.
      const settled = await db.settleAgentToolCall({
        actorAuthUserId: authUserId,
        actorMemberId: memberId,
        modelResultJson: null,
        outcomeReason: "tool_failed",
        resultJson: null,
        resultKind: null,
        runnerToken: started.runnerToken,
        status: "unavailable",
        subjectPersonIds: [],
        toolCallId,
        turnId: started.turnId,
      });
      assert.equal(settled.outcome, "settled");
      await assert.rejects(
        db.withAgentContext(context, () => rename("Late write")),
        { message: refusedMessage },
      );
      assert.deepEqual(
        (await state()).map((row) => [row.title, row.renamed]),
        [["Agent title", "1"]],
        "a late write from a settled call left nothing behind",
      );

      const completed = await db.completeAgentTurn({
        actorAuthUserId: authUserId,
        actorMemberId: memberId,
        runnerToken: started.runnerToken,
        turnId: started.turnId,
      });
      assert.equal(completed.outcome, "completed");
      await assert.rejects(
        db.withAgentContext(context, () => rename("After the turn")),
        { message: refusedMessage },
      );
    }

    // 9. roles_create_draft writes a draft Role, stamps its audit row and
    // focuses the conversation on it. -----------------------------------------
    {
      const draftTitle = "Synthetic Drafted Role";
      const started = await start(
        null,
        "Create a Role from this description",
        null,
        { companyId, roleId: null },
      );
      const { report } = run(started, [
        {
          toolCalls: [
            {
              input: {
                jobDescription: {
                  kind: "pasted_text",
                  text: "Synthetic job description for the runtime lane.",
                },
                title: draftTitle,
              },
              toolName: "roles_create_draft",
            },
          ],
        },
        { text: ["Created a draft."] },
      ]);
      assert.equal((await report).outcome, "succeeded", "draft turn outcome");
      const calls = await read<{
        id: string;
        result_kind: string;
        status: string;
      }>(
        "select id, status, result_kind from app.agent_tool_calls where turn_id = $1::uuid",
        [started.turnId],
      );
      assert.deepEqual(
        calls.map((call) => [call.status, call.result_kind]),
        [["ok", "role_draft"]],
        "the draft tool call settles ok",
      );
      const drafted = await read<{
        assigned_member_id: string | null;
        id: string;
        status: string;
      }>(
        "select id, status, assigned_member_id from app.roles where company_id = $1::uuid and title = $2",
        [companyId, draftTitle],
      );
      assert.equal(drafted.length, 1, "exactly one Role was created");
      const draftedRoleId = drafted[0]?.id;
      assert.ok(draftedRoleId, "the drafted Role has an id");
      assert.deepEqual(
        [drafted[0]?.status, drafted[0]?.assigned_member_id],
        ["draft", memberId],
        "the Role is a draft assigned to the Member",
      );
      const documents = await read<{ source_kind: string }>(
        "select source_kind from app.job_description_versions where role_id = $1::uuid",
        [draftedRoleId],
      );
      assert.deepEqual(
        documents.map((row) => row.source_kind),
        ["pasted_text"],
        "the pasted description is stored",
      );
      const audit = await read<{
        actor_kind: string;
        agent_tool_call_id: string | null;
        agent_turn_id: string | null;
        member_id: string | null;
      }>(
        `select actor_kind::text as actor_kind, member_id, agent_turn_id, agent_tool_call_id
         from app.audit_events
         where resource_id = $1::uuid and action = 'role.draft_created'`,
        [draftedRoleId],
      );
      assert.deepEqual(
        audit.map((row) => [
          row.actor_kind,
          row.member_id,
          row.agent_turn_id,
          row.agent_tool_call_id,
        ]),
        [["member", memberId, started.turnId, calls[0]?.id]],
        "the draft's audit row carries the turn and the tool call",
      );
      const focus = await read<{
        company_id: string | null;
        focus_source: string | null;
        role_id: string | null;
      }>(
        "select company_id, role_id, focus_source from app.agent_conversations where id = $1::uuid",
        [started.conversationId],
      );
      assert.deepEqual(
        focus.map((row) => [row.company_id, row.role_id, row.focus_source]),
        [[companyId, draftedRoleId, "agent"]],
        "the conversation's focus is the new Role",
      );
    }
    // 10. sourcing_propose_search saves an unapproved version from a ready
    // brief, stamps its audit row and writes one pending proposal that starts
    // nothing. ---------------------------------------------------------------
    {
      const brainId = randomUUID();
      const brainVersionId = randomUUID();
      await owner.query("begin");
      await owner.query("set local role provena_migrator");
      await owner.query(
        "insert into app.role_brains(id, role_id) values($1::uuid, $2::uuid)",
        [brainId, roleId],
      );
      await owner.query(
        `insert into app.role_brain_versions(
           id, role_brain_id, version_number, source, schema_version,
           content_checksum, section_coverage_json, created_by_member_id)
         values($1::uuid, $2::uuid, 1, 'human_edit', 1, $3, '{}'::jsonb, $4::uuid)`,
        [brainVersionId, brainId, `agent-runtime-${brainId}`, memberId],
      );
      await owner.query(
        `update app.role_brains
         set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
         where id = $2::uuid`,
        [brainVersionId, brainId],
      );
      await owner.query("commit");

      const started = await start(null, "Run the search for this role.", null, {
        companyId,
        roleId,
      });
      const answered = (answer: unknown) => ({
        answer,
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      });
      const anyCompanies = {
        any: true,
        companies: [],
        description: null,
        quantifier: "any",
      };
      const empty = emptySourcingBrief(null);
      const brief = {
        ...empty,
        items: {
          ...empty.items,
          excluded_companies: answered(anyCompanies),
          location: answered({
            any: true,
            countryCodes: [],
            places: [],
            relocationOk: null,
            workMode: "any",
          }),
          seniority: answered({
            any: true,
            leadsTeam: null,
            levels: [],
            maxYears: null,
            minYears: null,
          }),
          target_companies: answered(anyCompanies),
        },
      };
      const briefId = randomUUID();
      await owner.query("begin");
      await owner.query("set local role provena_migrator");
      await owner.query(
        `insert into app.agent_sourcing_briefs(
           id, conversation_id, company_id, role_id, version_number, brief_json,
           source, created_by_member_id)
         values($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1, $5::jsonb, 'member', $6::uuid)`,
        [
          briefId,
          started.conversationId,
          companyId,
          roleId,
          JSON.stringify(brief),
          memberId,
        ],
      );
      await owner.query("commit");

      const { report } = run(
        started,
        [
          {
            toolCalls: [
              {
                input: agentTurnRuntimeSearchInput(roleId),
                toolName: "sourcing_propose_search",
              },
            ],
          },
          { text: ["I proposed the search. Confirm the card to start it."] },
        ],
        silentSink,
        ["exa_search"],
      );
      assert.equal((await report).outcome, "succeeded", "search turn outcome");
      const calls = await read<{
        id: string;
        result_kind: string;
        status: string;
      }>(
        "select id, status, result_kind from app.agent_tool_calls where turn_id = $1::uuid",
        [started.turnId],
      );
      assert.deepEqual(
        calls.map((call) => [call.status, call.result_kind]),
        [["proposed", "sourcing_search_proposal"]],
        "the search tool call settles proposed",
      );
      const versions = await read<{
        agent_sourcing_brief_id: string | null;
        approved: string | null;
        lock_version: string;
        preferences: unknown;
        prompt_text: string | null;
        query_variants: number;
        source: string;
      }>(
        `select version_row.source::text as source,
           version_row.filters_json -> 'ranking' as preferences,
           version_row.agent_sourcing_brief_id, version_row.prompt_text,
           pg_catalog.jsonb_array_length(version_row.query_plan_json -> 'variants')::integer as query_variants,
           strategy_row.latest_approved_version_id::text as approved,
           strategy_row.lock_version::text as lock_version
         from app.strategy_versions as version_row
         join app.strategies as strategy_row on strategy_row.id = version_row.strategy_id
         where strategy_row.agent_conversation_id = $1::uuid`,
        [started.conversationId],
      );
      assert.deepEqual(
        versions.map((row) => [
          row.source,
          row.agent_sourcing_brief_id,
          row.prompt_text,
          row.query_variants,
          row.approved,
          row.lock_version,
        ]),
        [
          [
            "prompt_generated",
            briefId,
            "Synthetic engineers for the runtime lane.",
            1,
            null,
            "1",
          ],
        ],
        "one unapproved version holds the plan and the brief it was built from",
      );
      assert.deepEqual(
        versions[0]?.preferences,
        [
          {
            companyIds: null,
            kind: "judgement",
            max: null,
            min: null,
            signal: null,
            text: "Has led a team of ten.",
            values: null,
            weight: "medium",
          },
        ],
        "a preference, whose company ids are null, is saved as a ranking criterion",
      );
      const proposals = await read<{
        status: string;
        tier: string;
        tool_name: string;
      }>(
        `select status, tier, tool_name from app.agent_proposed_actions
         where conversation_id = $1::uuid`,
        [started.conversationId],
      );
      assert.deepEqual(
        proposals.map((row) => [row.status, row.tier, row.tool_name]),
        [["pending", "spend", "sourcing_propose_search"]],
        "one pending spend proposal exists",
      );
      const runs = await read<{ count: string }>(
        "select count(*)::text as count from app.sourcing_runs where role_id = $1::uuid",
        [roleId],
      );
      assert.equal(runs[0]?.count, "0", "no search run was started");
      const audit = await read<{
        agent_tool_call_id: string | null;
        agent_turn_id: string | null;
        member_id: string | null;
      }>(
        `select member_id, agent_turn_id, agent_tool_call_id
         from app.audit_events
         where action = 'agent.sourcing_search_saved' and member_id = $1::uuid`,
        [memberId],
      );
      assert.deepEqual(
        audit.map((row) => [
          row.member_id,
          row.agent_turn_id,
          row.agent_tool_call_id,
        ]),
        [[memberId, started.turnId, calls[0]?.id]],
        "the save's audit row carries the turn and the tool call",
      );

      // 11. Find more and the feedback read go through the real thread and
      // feedback doors. The chat's thread holds an unapproved version and no
      // search has run, so each is refused with no_search, and the thread
      // door has answered: the brief row the version was compiled from is the
      // brief the chat holds. -----------------------------------------------
      const more = await start(
        started.conversationId,
        "Find more like these.",
        null,
        { companyId, roleId },
      );
      const moreRun = run(
        more,
        [
          {
            toolCalls: [
              {
                input: { packId: null, roleId },
                toolName: "sourcing_find_more",
              },
              {
                input: { packId: null, roleId },
                toolName: "sourcing_get_feedback",
              },
            ],
          },
          { text: ["There is no finished search to continue yet."] },
        ],
        silentSink,
        ["exa_search"],
      );
      assert.equal(
        (await moreRun.report).outcome,
        "succeeded",
        "find more turn outcome",
      );
      const refusals = await read<{
        outcome_reason: string | null;
        status: string;
        tool_name: string;
      }>(
        `select tool_name, status, outcome_reason from app.agent_tool_calls
         where turn_id = $1::uuid order by started_at, tool_name`,
        [more.turnId],
      );
      assert.deepEqual(
        refusals
          .map((row) => [row.tool_name, row.status, row.outcome_reason])
          .toSorted(),
        [
          ["sourcing_find_more", "refused", "no_search"],
          ["sourcing_get_feedback", "refused", "no_search"],
        ],
        "with no search run, Find more and the feedback read are refused no_search",
      );
      const proposalsAfter = await read<{ count: string }>(
        "select count(*)::text as count from app.agent_proposed_actions where conversation_id = $1::uuid",
        [started.conversationId],
      );
      assert.equal(
        proposalsAfter[0]?.count,
        "1",
        "a refused Find more wrote no proposal",
      );
    }
    // 11. sourcing_propose_decisions reads through the real ports and refuses a
    // pack that is not the Role's before it writes anything. The pack it would
    // decide for is a real finished search, which the browser lane seeds. ------
    {
      const started = await start(
        null,
        "Reject the near misses from big banks.",
        null,
        { companyId, roleId },
      );
      const { report } = run(started, [
        {
          toolCalls: [
            {
              input: {
                band: "near_miss",
                candidateIds: null,
                decision: "reject",
                employers: ["Barclays"],
                packId: randomUUID(),
                reasonCodes: ["wrong_industry"],
                shortOn: null,
              },
              toolName: "sourcing_propose_decisions",
            },
          ],
        },
        {
          text: ["That pack is not one of this Role's, so I proposed nothing."],
        },
      ]);
      assert.equal(
        (await report).outcome,
        "succeeded",
        "decisions turn outcome",
      );
      const calls = await read<{
        outcome_reason: string | null;
        status: string;
        tier: string;
      }>(
        "select status, tier, outcome_reason from app.agent_tool_calls where turn_id = $1::uuid",
        [started.turnId],
      );
      assert.deepEqual(
        calls.map((call) => [call.status, call.tier]),
        [["refused", "candidate_decision"]],
        "the decisions tool call is refused under the candidate decision tier",
      );
      const proposals = await read<{ count: string }>(
        "select count(*)::text as count from app.agent_proposed_actions where turn_id = $1::uuid",
        [started.turnId],
      );
      assert.equal(
        proposals[0]?.count,
        "0",
        "a refused call writes no proposal",
      );
      const decisions = await read<{ count: string }>(
        "select count(*)::text as count from app.review_actions where actor_member_id = $1::uuid",
        [memberId],
      );
      assert.equal(decisions[0]?.count, "0", "no candidate was decided");
    }
  } finally {
    let cleanupFailed = false;
    await database?.close().catch(() => undefined);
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
        const owned =
          "(select id from app.agent_conversations where owner_member_id = $1::uuid)";
        await owner.query(
          `delete from app.agent_proposed_actions where conversation_id in ${owned}`,
          [memberId],
        );
        await owner.query(
          `delete from app.agent_sourcing_briefs where conversation_id in ${owned}`,
          [memberId],
        );
        await owner.query(
          `delete from app.strategy_versions where strategy_id in (select id from app.strategies where agent_conversation_id in ${owned})`,
          [memberId],
        );
        await owner.query(
          `delete from app.strategies where agent_conversation_id in ${owned}`,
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
        // A draft Role the agent created leaves rows a seeded Role does not.
        const companyRoles =
          "(select id from app.roles where company_id = $1::uuid)";
        await owner.query(
          `delete from app.idempotency_records
           where scope = 'role.create_draft' and resource_id in ${companyRoles}`,
          [companyId],
        );
        await owner.query(
          `delete from app.role_brain_versions where role_brain_id in (select id from app.role_brains where role_id in ${companyRoles})`,
          [companyId],
        );
        for (const table of [
          "job_description_versions",
          "role_brains",
          "role_target_events",
        ]) {
          await owner.query(
            `delete from app.${table} where role_id in ${companyRoles}`,
            [companyId],
          );
        }
        await owner.query("delete from app.roles where company_id = $1::uuid", [
          companyId,
        ]);
        await owner.query("delete from app.companies where id = $1::uuid", [
          companyId,
        ]);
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
        console.error("Agent turn runtime fixture cleanup failed.");
      }
    }
    await owner.end().catch(() => undefined);
    if (cleanupFailed) process.exitCode = 1;
  }
}

const silentSink: AgentTurnSink = {
  finished: () => undefined,
  stepFinished: () => undefined,
  stepStarted: () => undefined,
  textDelta: () => undefined,
  toolSettled: () => undefined,
  toolStarted: () => undefined,
};

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  if (!parseAgentTurnRuntimeArguments(process.argv.slice(2))) {
    console.error(
      "Usage: pnpm test:agent-turn-runtime (requires --confirm-disposable-local and --database-port=54322)",
    );
    process.exitCode = 2;
  } else {
    verifyAgentTurnRuntime().catch((error: unknown) => {
      // Only the lane's own assertions are echoed; a database error may quote data.
      console.error(
        error instanceof assert.AssertionError
          ? `Agent turn runtime failed: ${error.message}`
          : "Agent turn runtime failed.",
      );
      process.exitCode = 1;
    });
  }
}
