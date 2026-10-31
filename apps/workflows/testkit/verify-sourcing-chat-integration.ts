import { randomUUID } from "node:crypto";

import {
  loadSourcingWorkspace,
  requestSourcingChatTurn,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  type CompanyFactsProviderPort,
  type SourcingChatAgentOutcome,
  type SourcingChatAgentPort,
  type SourcingChatAgentRequest,
  type SourcingChatTurnTools,
  type SourcingPeoplePreviewPort,
  type SourcingRunScanCompanyFactsPorts,
} from "@provena/application";
import { estimateChecklistToolName } from "@provena/contracts";
import { createDatabase, type Database } from "@provena/database";
import {
  fakeResolvedCompanies,
  FakeSourcingExploreValues,
  FakeSourcingFindCompanies,
  FakeSourcingPeoplePreview,
  FakeSourcingResolve,
  RecordingEventPublisher,
  sourcingExploreValuesFakeFoundingTitles,
  sourcingFindCompaniesFakeCompanies,
} from "@provena/testkit";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../../../scripts/database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../../../scripts/database/local-supabase-topology.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import {
  reportWorkflowRuntimeChildFailure,
  type WorkflowRuntimeChildStage,
} from "../../../scripts/local/workflow-runtime-diagnostics.js";
import { createOutboxDispatcher } from "../src/inngest/outbox-dispatcher.js";
import { createRespondSourcingChat } from "../src/inngest/respond-sourcing-chat.js";

const failureMessage = "The local sourcing chat integration check failed.";

interface ChatFixture {
  readonly authUserId: string;
  readonly companyId: string;
  readonly memberId: string;
  readonly roleBrainId: string;
  readonly roleBrainItemId: string;
  readonly roleBrainVersionId: string;
  readonly roleId: string;
  readonly strategyId: string;
}

function fail(): never {
  throw new Error(failureMessage);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fixture(): ChatFixture {
  return Object.freeze({
    authUserId: randomUUID(),
    companyId: randomUUID(),
    memberId: randomUUID(),
    roleBrainId: randomUUID(),
    roleBrainItemId: randomUUID(),
    roleBrainVersionId: randomUUID(),
    roleId: randomUUID(),
    strategyId: randomUUID(),
  });
}

async function insertFixture(owner: Client, input: ChatFixture): Promise<void> {
  const suffix = input.companyId.replaceAll("-", "");
  await owner.query("begin");
  try {
    await owner.query("insert into auth.users (id) values ($1::uuid)", [
      input.authUserId,
    ]);
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.members (
         id, auth_user_id, email, display_name, status
       ) values ($1::uuid, $2::uuid, $3::text, 'Synthetic Sourcing Chat CPL', 'active')`,
      [
        input.memberId,
        input.authUserId,
        `sourcing-chat-${suffix}@example.invalid`,
      ],
    );
    await owner.query(
      `insert into app.companies (
         id, name, slug, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, 'Synthetic Sourcing Chat Company', $2::text, 'active', 'UTC', $3::uuid
       )`,
      [input.companyId, `sourcing-chat-${suffix}`, input.memberId],
    );
    await owner.query(
      `insert into app.roles (
         id, company_id, title, status, time_zone, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 'Synthetic Founding AE Role', 'active', 'UTC', $3::uuid
       )`,
      [input.roleId, input.companyId, input.memberId],
    );
    await owner.query(
      `insert into app.role_brains (id, role_id) values ($1::uuid, $2::uuid)`,
      [input.roleBrainId, input.roleId],
    );
    // A thread exists before its first turn (PRO-326): the Role opens with one
    // blank thread, which the first message below fills.
    await owner.query(
      `insert into app.strategies (id, role_id) values ($1::uuid, $2::uuid)`,
      [input.strategyId, input.roleId],
    );
    await owner.query(
      `insert into app.role_brain_versions (
         id, role_brain_id, version_number, source, schema_version,
         content_checksum, section_coverage_json, created_by_member_id
       ) values (
         $1::uuid, $2::uuid, 1, 'human_edit', 1, 'synthetic-checksum',
         pg_catalog.jsonb_build_object(
           'must_have', 'covered',
           'nice_to_have', 'not_covered',
           'anti_pattern', 'not_covered',
           'target_company', 'not_covered',
           'target_background', 'not_covered',
           'salary_band', 'not_covered',
           'location_rule', 'not_covered',
           'seniority', 'not_covered',
           'selling_point', 'not_covered'
         ), $3::uuid
       )`,
      [input.roleBrainVersionId, input.roleBrainId, input.memberId],
    );
    await owner.query(
      `insert into app.role_brain_items (
         id, role_brain_version_id, stable_key, section, display_text,
         ordinal, origin_kind, created_by_member_id, evidence_exemption_reason
       ) values (
         $1::uuid, $2::uuid, 'must_have:synthetic', 'must_have',
         'Founding sales experience', 0, 'human_authored', $3::uuid,
         'Synthetic local integration evidence.'
       )`,
      [input.roleBrainItemId, input.roleBrainVersionId, input.memberId],
    );
    await owner.query(
      `update app.role_brains
       set current_version_id = $1::uuid, latest_approved_version_id = $1::uuid
       where id = $2::uuid`,
      [input.roleBrainVersionId, input.roleBrainId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/** One scheduled scan of the generic dispatcher over the real outbox. */
async function scanGenericDispatcher(
  worker: Database,
  publisher: RecordingEventPublisher,
) {
  const dispatcher = createOutboxDispatcher(
    new Inngest({ id: "local-sourcing-chat-dispatch", isDev: true }),
    worker,
    { claimToken: randomUUID, now: () => new Date(), publisher },
  );
  return new InngestTestEngine({ function: dispatcher }).execute({
    events: [
      { data: { cron: "*/1 * * * *" }, name: "inngest/scheduled.timer" },
    ],
  });
}

async function runWorkerOnce(
  worker: Database,
  agent: SourcingChatAgentPort,
  envelope: unknown,
  tools: Partial<SourcingChatTurnTools> = {},
) {
  const workerFunction = createRespondSourcingChat(
    new Inngest({ id: "local-sourcing-chat-worker", isDev: true }),
    worker,
    agent,
    {
      companyFacts: tools.companyFacts ?? null,
      explore: tools.explore ?? unavailableSourcingExploreValues,
      findCompanies: tools.findCompanies ?? unavailableSourcingFindCompanies,
      preview: tools.preview ?? unavailableSourcingPeoplePreview,
      resolve: tools.resolve ?? unavailableSourcingResolve,
    },
  );
  return new InngestTestEngine({ function: workerFunction }).execute({
    events: [
      { data: envelope, name: "provena/sourcing-chat.turn.requested.v1" },
    ],
  });
}

const cannedOutcome: SourcingChatAgentOutcome = Object.freeze({
  assumptions: Object.freeze([]),
  costMinor: 0,
  inputTokenCount: 0,
  outcome: "drafted" as const,
  outputTokenCount: 0,
  questions: null,
  reply: "I set up a starting search for founding account executives.",
  spec: Object.freeze({
    filters: Object.freeze([
      Object.freeze({
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze(["Founding Account Executive"]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  }),
});

async function exercise(
  owner: Client,
  web: Database,
  worker: Database,
  input: ChatFixture,
): Promise<void> {
  // ---- First turn: appends version one to the Role's blank thread through
  // the real worker. ----
  const requested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Find founding account executives",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!requested.ok || requested.turn.wasReplayed) fail();

  const publisher = new RecordingEventPublisher();
  const dispatched = await scanGenericDispatcher(worker, publisher);
  if (dispatched.error !== undefined) fail();
  const publication = publisher.published.find(
    (event) => event.externalEventId === requested.turn.outboxEventId,
  );
  const publishedEnvelope = publication?.envelope;
  if (
    publication?.externalEventId !== requested.turn.outboxEventId ||
    !isRecord(publishedEnvelope) ||
    publishedEnvelope.recordId !== requested.turn.jobId
  ) {
    fail();
  }

  const completed = await runWorkerOnce(
    worker,
    Object.freeze({ respond: () => Promise.resolve(cannedOutcome) }),
    publication.envelope,
  );
  if (completed.error !== undefined) fail();

  const settled = await owner.query<{
    result_version_id: string | null;
    strategy_current_version_id: string | null;
    turn_agent_reply: string | null;
    turn_status: string;
    version_source: string | null;
  }>(
    `select
       turn_row.status as turn_status,
       turn_row.agent_reply as turn_agent_reply,
       turn_row.result_version_id,
       strategy_row.current_version_id as strategy_current_version_id,
       version_row.source::text as version_source
     from app.sourcing_chat_turns as turn_row
     left join app.strategies as strategy_row on strategy_row.id = turn_row.strategy_id
     left join app.strategy_versions as version_row
       on version_row.id = turn_row.result_version_id
     where turn_row.id = $1::uuid`,
    [requested.turn.turnId],
  );
  const settledRow = settled.rows[0];
  if (
    settledRow?.turn_status !== "succeeded" ||
    settledRow.turn_agent_reply === null ||
    settledRow.result_version_id === null ||
    settledRow.strategy_current_version_id !== settledRow.result_version_id ||
    settledRow.version_source !== "prompt_generated"
  ) {
    fail();
  }

  const reloaded = await loadSourcingWorkspace(
    web,
    { actorAuthUserId: input.authUserId, actorMemberId: input.memberId },
    input.roleId,
    input.strategyId,
  );
  if (!reloaded.ok) fail();
  const reloadedTurn = reloaded.snapshot.turns.find(
    (turn) => turn.id === requested.turn.turnId,
  );
  if (
    reloadedTurn?.status !== "succeeded" ||
    reloadedTurn.agentReply === null ||
    reloaded.snapshot.currentVersion?.id !== settledRow.result_version_id
  ) {
    fail();
  }

  // ---- Duplicate delivery of the same event is a no-op. ----
  const replayedRun = await runWorkerOnce(
    worker,
    Object.freeze({ respond: () => Promise.resolve(cannedOutcome) }),
    publication.envelope,
  );
  if (replayedRun.error !== undefined) fail();
  const versionCountAfterReplay = await owner.query<{ count: string }>(
    `select pg_catalog.count(*)::text as count
     from app.strategy_versions as version_row
     where version_row.strategy_id = (
       select strategy_id from app.sourcing_chat_turns where id = $1::uuid
     )`,
    [requested.turn.turnId],
  );
  if (versionCountAfterReplay.rows[0]?.count !== "1") fail();

  // ---- A later turn's claim carries the prior succeeded turn as memory. ----
  const memoryRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Make it New York only",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!memoryRequested.ok) fail();

  const memoryPublisher = new RecordingEventPublisher();
  const memoryDispatched = await scanGenericDispatcher(worker, memoryPublisher);
  if (memoryDispatched.error !== undefined) fail();
  const memoryPublication = memoryPublisher.published.find(
    (event) => event.externalEventId === memoryRequested.turn.outboxEventId,
  );
  if (memoryPublication === undefined) fail();

  let capturedRecentTurns: unknown;
  const memoryRun = await runWorkerOnce(
    worker,
    Object.freeze({
      respond: (request: SourcingChatAgentRequest) => {
        capturedRecentTurns = request.recentTurns;
        return Promise.resolve(cannedOutcome);
      },
    }),
    memoryPublication.envelope,
  );
  if (memoryRun.error !== undefined) fail();
  if (
    !Array.isArray(capturedRecentTurns) ||
    capturedRecentTurns.length !== 1 ||
    capturedRecentTurns[0]?.memberMessage !==
      "Find founding account executives" ||
    capturedRecentTurns[0]?.agentReply !==
      "I set up a starting search for founding account executives."
  ) {
    fail();
  }

  // ---- A second turn whose base goes stale between claim and completion. ----
  const secondRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Add a ranking signal",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!secondRequested.ok) fail();

  const secondPublisher = new RecordingEventPublisher();
  const secondDispatched = await scanGenericDispatcher(worker, secondPublisher);
  if (secondDispatched.error !== undefined) fail();
  const secondPublication = secondPublisher.published.find(
    (event) => event.externalEventId === secondRequested.turn.outboxEventId,
  );
  if (secondPublication === undefined) fail();

  // The agent's own response is where the race is injected: a concurrent
  // human edit lands between this turn's claim and its completion, exactly
  // as another browser tab's save would.
  const racingAgent: SourcingChatAgentPort = Object.freeze({
    respond: async () => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        await owner.query(
          `insert into app.strategy_versions (
             id, strategy_id, version_number, parent_version_id, source,
             role_brain_version_id, filters_json, filters_display_text,
             criteria_display_text, change_reason, created_by_member_id
           )
           select
             pg_catalog.gen_random_uuid(), strategy_row.id,
             coalesce(
               (select pg_catalog.max(version_row.version_number)
                from app.strategy_versions as version_row
                where version_row.strategy_id = strategy_row.id),
               0
             ) + 1,
             strategy_row.current_version_id,
             'human_edit', $2::uuid, '{"filters":[],"ranking":[],"sort":"stable"}'::jsonb,
             'No filters selected.', 'No ranking criteria yet.',
             'A concurrent human edit raced this turn.', $3::uuid
           from app.strategies as strategy_row
           where strategy_row.role_id = $1::uuid
           returning id`,
          [input.roleId, input.roleBrainVersionId, input.memberId],
        );
        await owner.query(
          `update app.strategies as strategy_row
           set current_version_id = (
             select id from app.strategy_versions
             where strategy_id = strategy_row.id
             order by version_number desc limit 1
           ), lock_version = lock_version + 1
           where strategy_row.role_id = $1::uuid`,
          [input.roleId],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        throw error;
      }
      return cannedOutcome;
    },
  });

  const secondCompleted = await runWorkerOnce(
    worker,
    racingAgent,
    secondPublication.envelope,
  );
  if (secondCompleted.error !== undefined) fail();

  const secondSettled = await owner.query<{
    error_code: string | null;
    status: string;
  }>(
    `select status, error_code from app.sourcing_chat_turns where id = $1::uuid`,
    [secondRequested.turn.turnId],
  );
  if (
    secondSettled.rows[0]?.status !== "failed" ||
    secondSettled.rows[0]?.error_code !== "sourcing_chat_base_stale"
  ) {
    fail();
  }
  const finalVersionCount = await owner.query<{ count: string }>(
    `select pg_catalog.count(*)::text as count
     from app.strategy_versions as version_row
     where version_row.strategy_id = (
       select strategy_id from app.sourcing_chat_turns where id = $1::uuid
     )`,
    [requested.turn.turnId],
  );
  // The human edit's version exists (2), but the raced turn appended nothing.
  if (finalVersionCount.rows[0]?.count !== "2") fail();

  // ---- F8 (PRO-258): a turn whose fake agent drives the real tool loop
  // against a fake resolve port, proving the saved `past_company` id came
  // from an actual grounded tool result -- never a shortcut. ----
  const resolveRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Find engineers who worked at Ramp",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!resolveRequested.ok) fail();
  const resolvePublisher = new RecordingEventPublisher();
  const resolveDispatched = await scanGenericDispatcher(
    worker,
    resolvePublisher,
  );
  if (resolveDispatched.error !== undefined) fail();
  const resolvePublication = resolvePublisher.published.find(
    (event) => event.externalEventId === resolveRequested.turn.outboxEventId,
  );
  if (resolvePublication === undefined) fail();

  const fakeResolve = new FakeSourcingResolve();
  const resolvingAgent: SourcingChatAgentPort = Object.freeze({
    respond: async (request: SourcingChatAgentRequest) => {
      if (request.tools === null) throw new Error("expected tools");
      const callId = "grounded-call-1";
      const outcome = await request.tools.executeRound([
        Object.freeze({
          callId,
          name: "resolve",
          rawArguments: JSON.stringify({
            kind: "company",
            queries: ["Ramp"],
          }),
        }),
      ]);
      if (outcome.outcome !== "completed")
        throw new Error("expected completed");
      const raw = outcome.outputs.find((o) => o.callId === callId)?.output;
      const parsed = JSON.parse(raw ?? "{}") as {
        untrustedToolResult?: {
          results?: readonly {
            matches?: readonly { companyId: number; name: string }[];
          }[];
        };
      };
      const match = parsed.untrustedToolResult?.results?.[0]?.matches?.[0];
      if (match === undefined) throw new Error("expected a grounded match");
      return Object.freeze({
        assumptions: Object.freeze([]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: `I set up a search for people who worked at ${match.name}.`,
        spec: Object.freeze({
          filters: Object.freeze([
            Object.freeze({
              companyIds: Object.freeze([match.companyId]),
              field: "past_company",
              max: null,
              min: null,
              mode: "include",
              radiusKm: null,
              values: Object.freeze([match.name]),
            }),
          ]),
          ranking: Object.freeze([]),
          sort: "stable",
        }),
      });
    },
  });

  const resolveCompleted = await runWorkerOnce(
    worker,
    resolvingAgent,
    resolvePublication.envelope,
    { resolve: fakeResolve },
  );
  if (resolveCompleted.error !== undefined) fail();

  const resolveSettled = await owner.query<{
    filters_json: unknown;
    tool_call_count: number;
    turn_status: string;
  }>(
    `select
       turn_row.status as turn_status,
       turn_row.tool_call_count,
       version_row.filters_json
     from app.sourcing_chat_turns as turn_row
     left join app.strategy_versions as version_row
       on version_row.id = turn_row.result_version_id
     where turn_row.id = $1::uuid`,
    [resolveRequested.turn.turnId],
  );
  const resolveRow = resolveSettled.rows[0];
  const filters = isRecord(resolveRow?.filters_json)
    ? resolveRow.filters_json.filters
    : undefined;
  if (
    resolveRow?.turn_status !== "succeeded" ||
    resolveRow.tool_call_count !== 1 ||
    !Array.isArray(filters) ||
    filters[0]?.field !== "past_company" ||
    filters[0]?.companyIds?.[0] !== fakeResolvedCompanies.Ramp.companyId ||
    filters[0]?.values?.[0] !== fakeResolvedCompanies.Ramp.name
  ) {
    fail();
  }

  // ---- An ungrounded id (never returned by this turn's own tool calls,
  // and absent from the base spec) is refused: no version is appended. ----
  const ungroundedRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Also require Acme Corp",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!ungroundedRequested.ok) fail();
  const ungroundedPublisher = new RecordingEventPublisher();
  const ungroundedDispatched = await scanGenericDispatcher(
    worker,
    ungroundedPublisher,
  );
  if (ungroundedDispatched.error !== undefined) fail();
  const ungroundedPublication = ungroundedPublisher.published.find(
    (event) => event.externalEventId === ungroundedRequested.turn.outboxEventId,
  );
  if (ungroundedPublication === undefined) fail();

  const versionCountBeforeUngrounded = await owner.query<{ count: string }>(
    `select pg_catalog.count(*)::text as count
     from app.strategy_versions as version_row
     where version_row.strategy_id = (
       select strategy_id from app.sourcing_chat_turns where id = $1::uuid
     )`,
    [resolveRequested.turn.turnId],
  );

  const hallucinatingAgent: SourcingChatAgentPort = Object.freeze({
    respond: async () =>
      Object.freeze({
        assumptions: Object.freeze([]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: "I added Acme Corp.",
        spec: Object.freeze({
          filters: Object.freeze([
            Object.freeze({
              companyIds: Object.freeze([424_242]),
              field: "past_company",
              max: null,
              min: null,
              mode: "include",
              radiusKm: null,
              values: Object.freeze(["Acme Corp"]),
            }),
          ]),
          ranking: Object.freeze([]),
          sort: "stable",
        }),
      }),
  });

  const ungroundedCompleted = await runWorkerOnce(
    worker,
    hallucinatingAgent,
    ungroundedPublication.envelope,
    { resolve: new FakeSourcingResolve() },
  );
  if (ungroundedCompleted.error !== undefined) fail();

  const ungroundedSettled = await owner.query<{
    error_code: string | null;
    status: string;
  }>(
    `select status, error_code from app.sourcing_chat_turns where id = $1::uuid`,
    [ungroundedRequested.turn.turnId],
  );
  if (
    ungroundedSettled.rows[0]?.status !== "failed" ||
    ungroundedSettled.rows[0]?.error_code !== "sourcing_chat_output_invalid"
  ) {
    fail();
  }
  const versionCountAfterUngrounded = await owner.query<{ count: string }>(
    `select pg_catalog.count(*)::text as count
     from app.strategy_versions as version_row
     where version_row.strategy_id = (
       select strategy_id from app.sourcing_chat_turns where id = $1::uuid
     )`,
    [resolveRequested.turn.turnId],
  );
  if (
    versionCountAfterUngrounded.rows[0]?.count !==
    versionCountBeforeUngrounded.rows[0]?.count
  ) {
    fail();
  }

  // ---- F9 (PRO-259): preview_people tests a draft against a fake preview
  // port, reads a zero-result remark, repairs the spec, and the kept
  // preview survives only because its compiled filters equal the final
  // saved spec. ----
  const zeroResultSpec = Object.freeze({
    filters: Object.freeze([
      Object.freeze({
        companyIds: null,
        field: "person_city",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze(["Nowhereville"]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });
  const repairedSpec = Object.freeze({
    filters: Object.freeze([
      Object.freeze({
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze(["Engineer"]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });

  const previewRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Find engineers in a city that does not exist",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!previewRequested.ok) fail();
  const previewPublisher = new RecordingEventPublisher();
  const previewDispatched = await scanGenericDispatcher(
    worker,
    previewPublisher,
  );
  if (previewDispatched.error !== undefined) fail();
  const previewPublication = previewPublisher.published.find(
    (event) => event.externalEventId === previewRequested.turn.outboxEventId,
  );
  if (previewPublication === undefined) fail();

  const fakePreview = new FakeSourcingPeoplePreview("empty_with_remarks");
  const previewingAgent: SourcingChatAgentPort = Object.freeze({
    respond: async (request: SourcingChatAgentRequest) => {
      if (request.tools === null) throw new Error("expected tools");
      const zeroResult = await request.tools.executeRound([
        Object.freeze({
          callId: "preview-zero",
          name: "preview_people",
          rawArguments: JSON.stringify({ sample: 5, spec: zeroResultSpec }),
        }),
      ]);
      if (zeroResult.outcome !== "completed") {
        throw new Error("expected completed");
      }
      fakePreview.setScenario("accepted");
      const repaired = await request.tools.executeRound([
        Object.freeze({
          callId: "preview-repaired",
          name: "preview_people",
          rawArguments: JSON.stringify({ sample: 5, spec: repairedSpec }),
        }),
      ]);
      if (repaired.outcome !== "completed") {
        throw new Error("expected completed");
      }
      return Object.freeze({
        assumptions: Object.freeze([
          "Relaxed the city filter after it matched nobody.",
        ]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: "I widened the search after the city filter matched nobody.",
        spec: repairedSpec,
      });
    },
  });

  const previewCompleted = await runWorkerOnce(
    worker,
    previewingAgent,
    previewPublication.envelope,
    { preview: fakePreview, resolve: new FakeSourcingResolve() },
  );
  if (previewCompleted.error !== undefined) fail();

  const previewSettled = await owner.query<{
    credits_used_milli: number;
    preview_json: Readonly<{
      matchCount: number | null;
      samples: readonly unknown[];
    }> | null;
    tool_call_count: number;
    turn_status: string;
  }>(
    `select status as turn_status, tool_call_count, credits_used_milli,
       preview_json
     from app.sourcing_chat_turns where id = $1::uuid`,
    [previewRequested.turn.turnId],
  );
  const previewRow = previewSettled.rows[0];
  if (
    previewRow?.turn_status !== "succeeded" ||
    previewRow.tool_call_count !== 2 ||
    previewRow.credits_used_milli !== 60 ||
    previewRow.preview_json === null ||
    previewRow.preview_json.matchCount !== 1_240 ||
    previewRow.preview_json.samples.length !== 1
  ) {
    fail();
  }

  // ---- A preview whose compiled filters differ from the final saved spec
  // is discarded: preview_json is null even though a preview_people call
  // succeeded this turn. ----
  const discardRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Actually, only sales titles",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!discardRequested.ok) fail();
  const discardPublisher = new RecordingEventPublisher();
  const discardDispatched = await scanGenericDispatcher(
    worker,
    discardPublisher,
  );
  if (discardDispatched.error !== undefined) fail();
  const discardPublication = discardPublisher.published.find(
    (event) => event.externalEventId === discardRequested.turn.outboxEventId,
  );
  if (discardPublication === undefined) fail();

  const finalSpec = Object.freeze({
    filters: Object.freeze([
      Object.freeze({
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        radiusKm: null,
        values: Object.freeze(["Account Executive"]),
      }),
    ]),
    ranking: Object.freeze([]),
    sort: "stable",
  });
  const changedMindAgent: SourcingChatAgentPort = Object.freeze({
    respond: async (request: SourcingChatAgentRequest) => {
      if (request.tools === null) throw new Error("expected tools");
      const previewed = await request.tools.executeRound([
        Object.freeze({
          callId: "preview-1",
          name: "preview_people",
          rawArguments: JSON.stringify({ sample: 5, spec: repairedSpec }),
        }),
      ]);
      if (previewed.outcome !== "completed") {
        throw new Error("expected completed");
      }
      return Object.freeze({
        assumptions: Object.freeze([]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: "I changed it to sales titles instead.",
        spec: finalSpec,
      });
    },
  });

  const discardCompleted = await runWorkerOnce(
    worker,
    changedMindAgent,
    discardPublication.envelope,
    {
      preview: new FakeSourcingPeoplePreview("accepted"),
      resolve: new FakeSourcingResolve(),
    },
  );
  if (discardCompleted.error !== undefined) fail();

  const discardSettled = await owner.query<{
    preview_json: unknown;
    turn_status: string;
  }>(
    `select status as turn_status, preview_json
     from app.sourcing_chat_turns where id = $1::uuid`,
    [discardRequested.turn.turnId],
  );
  if (
    discardSettled.rows[0]?.turn_status !== "succeeded" ||
    discardSettled.rows[0]?.preview_json !== null
  ) {
    fail();
  }

  // ---- A fourth preview_people call in one turn answers cap_reached
  // without a fourth provider call. ----
  const cappedRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Try a few different searches",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!cappedRequested.ok) fail();
  const cappedPublisher = new RecordingEventPublisher();
  const cappedDispatched = await scanGenericDispatcher(worker, cappedPublisher);
  if (cappedDispatched.error !== undefined) fail();
  const cappedPublication = cappedPublisher.published.find(
    (event) => event.externalEventId === cappedRequested.turn.outboxEventId,
  );
  if (cappedPublication === undefined) fail();

  const fakeCapPreview = new FakeSourcingPeoplePreview("accepted");
  let fourthPreviewStatus: unknown;
  const previewHungryAgent: SourcingChatAgentPort = Object.freeze({
    respond: async (request: SourcingChatAgentRequest) => {
      if (request.tools === null) throw new Error("expected tools");
      const outcome = await request.tools.executeRound(
        Array.from({ length: 4 }, (_unused, index) =>
          Object.freeze({
            callId: `preview-cap-${String(index)}`,
            name: "preview_people",
            rawArguments: JSON.stringify({ sample: 5, spec: repairedSpec }),
          }),
        ),
      );
      if (outcome.outcome !== "completed") {
        throw new Error("expected completed");
      }
      fourthPreviewStatus = JSON.parse(outcome.outputs[3]!.output)
        .untrustedToolResult.status;
      return Object.freeze({
        assumptions: Object.freeze([]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: "I tested a few variations and settled on this one.",
        spec: repairedSpec,
      });
    },
  });

  const cappedCompleted = await runWorkerOnce(
    worker,
    previewHungryAgent,
    cappedPublication.envelope,
    { preview: fakeCapPreview, resolve: new FakeSourcingResolve() },
  );
  if (cappedCompleted.error !== undefined) fail();
  if (fourthPreviewStatus !== "cap_reached") fail();
  if (fakeCapPreview.requests.length !== 3) fail();

  // ---- F10 (PRO-260): a turn whose fake agent drives the real tool loop
  // against a fake explore_values port, proving the saved title filter's
  // values came from the tool's own returned vocabulary -- never a guess. ----
  const exploreRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Find founding AEs",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!exploreRequested.ok) fail();
  const explorePublisher = new RecordingEventPublisher();
  const exploreDispatched = await scanGenericDispatcher(
    worker,
    explorePublisher,
  );
  if (exploreDispatched.error !== undefined) fail();
  const explorePublication = explorePublisher.published.find(
    (event) => event.externalEventId === exploreRequested.turn.outboxEventId,
  );
  if (explorePublication === undefined) fail();

  const fakeExplore = new FakeSourcingExploreValues();
  const exploringAgent: SourcingChatAgentPort = Object.freeze({
    respond: async (request: SourcingChatAgentRequest) => {
      if (request.tools === null) throw new Error("expected tools");
      const callId = "explore-call-1";
      const outcome = await request.tools.executeRound([
        Object.freeze({
          callId,
          name: "explore_values",
          rawArguments: JSON.stringify({
            field: "current_title",
            query: "founding",
          }),
        }),
      ]);
      if (outcome.outcome !== "completed") {
        throw new Error("expected completed");
      }
      const raw = outcome.outputs.find((o) => o.callId === callId)?.output;
      const parsed = JSON.parse(raw ?? "{}") as {
        untrustedToolResult?: { values?: readonly string[] };
      };
      const values = parsed.untrustedToolResult?.values ?? [];
      if (values.length === 0) throw new Error("expected explored values");
      return Object.freeze({
        assumptions: Object.freeze([]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: `I searched for these exact titles: ${values.join(", ")}.`,
        spec: Object.freeze({
          filters: Object.freeze([
            Object.freeze({
              companyIds: null,
              field: "current_title",
              max: null,
              min: null,
              mode: "include",
              radiusKm: null,
              values: Object.freeze([...values]),
            }),
          ]),
          ranking: Object.freeze([]),
          sort: "stable",
        }),
      });
    },
  });

  const exploreCompleted = await runWorkerOnce(
    worker,
    exploringAgent,
    explorePublication.envelope,
    { explore: fakeExplore, resolve: new FakeSourcingResolve() },
  );
  if (exploreCompleted.error !== undefined) fail();

  const exploreSettled = await owner.query<{
    filters_json: unknown;
    tool_call_count: number;
    turn_status: string;
  }>(
    `select
       turn_row.status as turn_status,
       turn_row.tool_call_count,
       version_row.filters_json
     from app.sourcing_chat_turns as turn_row
     left join app.strategy_versions as version_row
       on version_row.id = turn_row.result_version_id
     where turn_row.id = $1::uuid`,
    [exploreRequested.turn.turnId],
  );
  const exploreRow = exploreSettled.rows[0];
  const exploreFilters = isRecord(exploreRow?.filters_json)
    ? exploreRow.filters_json.filters
    : undefined;
  if (
    exploreRow?.turn_status !== "succeeded" ||
    exploreRow.tool_call_count !== 1 ||
    !Array.isArray(exploreFilters) ||
    exploreFilters[0]?.field !== "current_title" ||
    JSON.stringify(exploreFilters[0]?.values) !==
      JSON.stringify(sourcingExploreValuesFakeFoundingTitles)
  ) {
    fail();
  }
  if (fakeExplore.requests.length !== 1) fail();

  // ---- F11 (PRO-261): a turn whose fake agent drives the real tool loop
  // against a fake find_companies port, proving the saved past_company
  // filter's ids and canonical names came from the tool's own returned
  // companies -- never a guess. A second call in the same turn is refused as
  // cap_reached, since the tool may be issued at most once per turn. ----
  const findCompaniesRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Find engineers from high-growth startups",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!findCompaniesRequested.ok) fail();
  const findCompaniesPublisher = new RecordingEventPublisher();
  const findCompaniesDispatched = await scanGenericDispatcher(
    worker,
    findCompaniesPublisher,
  );
  if (findCompaniesDispatched.error !== undefined) fail();
  const findCompaniesPublication = findCompaniesPublisher.published.find(
    (event) =>
      event.externalEventId === findCompaniesRequested.turn.outboxEventId,
  );
  if (findCompaniesPublication === undefined) fail();

  const fakeFindCompanies = new FakeSourcingFindCompanies();
  let secondFindCompaniesStatus: unknown;
  const findCompaniesAgent: SourcingChatAgentPort = Object.freeze({
    respond: async (request: SourcingChatAgentRequest) => {
      if (request.tools === null) throw new Error("expected tools");
      const callId = "find-companies-call-1";
      const outcome = await request.tools.executeRound([
        Object.freeze({
          callId,
          name: "find_companies",
          rawArguments: JSON.stringify({
            filters: [
              {
                field: "headcount_growth_12m",
                max: null,
                min: "100",
                values: null,
              },
            ],
            limit: 10,
          }),
        }),
      ]);
      if (outcome.outcome !== "completed") {
        throw new Error("expected completed");
      }
      const raw = outcome.outputs.find((o) => o.callId === callId)?.output;
      const parsed = JSON.parse(raw ?? "{}") as {
        untrustedToolResult?: {
          companies?: readonly { companyId: number; name: string }[];
        };
      };
      const companies = parsed.untrustedToolResult?.companies ?? [];
      if (companies.length === 0) throw new Error("expected found companies");

      // A second call in the same turn proves the one-per-turn cap.
      const second = await request.tools.executeRound([
        Object.freeze({
          callId: "find-companies-call-2",
          name: "find_companies",
          rawArguments: JSON.stringify({
            filters: [
              { field: "acquired", max: null, min: null, values: null },
            ],
            limit: 10,
          }),
        }),
      ]);
      if (second.outcome === "completed") {
        secondFindCompaniesStatus = JSON.parse(second.outputs[0]!.output)
          .untrustedToolResult.status;
      }

      return Object.freeze({
        assumptions: Object.freeze([
          "Defined high-growth as at least 100% year-over-year headcount growth.",
        ]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: `I found companies with at least 100% headcount growth: ${companies.map((company) => company.name).join(", ")}.`,
        spec: Object.freeze({
          filters: Object.freeze([
            Object.freeze({
              companyIds: Object.freeze(
                companies.map((company) => company.companyId),
              ),
              field: "past_company",
              max: null,
              min: null,
              mode: "include",
              radiusKm: null,
              values: Object.freeze(companies.map((company) => company.name)),
            }),
          ]),
          ranking: Object.freeze([]),
          sort: "stable",
        }),
      });
    },
  });

  const findCompaniesCompleted = await runWorkerOnce(
    worker,
    findCompaniesAgent,
    findCompaniesPublication.envelope,
    { findCompanies: fakeFindCompanies, resolve: new FakeSourcingResolve() },
  );
  if (findCompaniesCompleted.error !== undefined) fail();
  if (secondFindCompaniesStatus !== "cap_reached") fail();

  const findCompaniesSettled = await owner.query<{
    credits_used_milli: number;
    filters_json: unknown;
    tool_call_count: number;
    turn_status: string;
  }>(
    `select
       turn_row.status as turn_status,
       turn_row.tool_call_count,
       turn_row.credits_used_milli,
       version_row.filters_json
     from app.sourcing_chat_turns as turn_row
     left join app.strategy_versions as version_row
       on version_row.id = turn_row.result_version_id
     where turn_row.id = $1::uuid`,
    [findCompaniesRequested.turn.turnId],
  );
  const findCompaniesRow = findCompaniesSettled.rows[0];
  const findCompaniesFilters = isRecord(findCompaniesRow?.filters_json)
    ? findCompaniesRow.filters_json.filters
    : undefined;
  const pastCompanyFilter = Array.isArray(findCompaniesFilters)
    ? findCompaniesFilters.find(
        (filter: unknown) =>
          isRecord(filter) && filter.field === "past_company",
      )
    : undefined;
  // Two, not one: the refused second call still spends one of the eight
  // shared tool calls, while the fake port saw, and was billed for, only one.
  if (
    findCompaniesRow?.turn_status !== "succeeded" ||
    findCompaniesRow.tool_call_count !== 2 ||
    findCompaniesRow.credits_used_milli !== 60 ||
    !isRecord(pastCompanyFilter) ||
    JSON.stringify(pastCompanyFilter.companyIds) !==
      JSON.stringify(
        sourcingFindCompaniesFakeCompanies.map((company) => company.companyId),
      ) ||
    JSON.stringify(pastCompanyFilter.values) !==
      JSON.stringify(
        sourcingFindCompaniesFakeCompanies.map((company) => company.name),
      )
  ) {
    fail();
  }
  if (fakeFindCompanies.requests.length !== 1) fail();

  // ---- F12 (PRO-262): a turn whose fake agent drives two hosted web_search
  // rounds through `recordHostedRound` (spending the whole two-search cap)
  // followed by a real `resolve` round, proving tool_call_count counts the
  // hosted searches, web_sources_json persists via the real completion door,
  // the grounded company id carries the tool's own canonical name, and a
  // third search is no longer offered once the cap is spent. ----
  const webSearchRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Find engineers at this year's YC batch companies",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!webSearchRequested.ok) fail();
  const webSearchPublisher = new RecordingEventPublisher();
  const webSearchDispatched = await scanGenericDispatcher(
    worker,
    webSearchPublisher,
  );
  if (webSearchDispatched.error !== undefined) fail();
  const webSearchPublication = webSearchPublisher.published.find(
    (event) => event.externalEventId === webSearchRequested.turn.outboxEventId,
  );
  if (webSearchPublication === undefined) fail();

  const fakeResolveForWebSearch = new FakeSourcingResolve();
  let remainingCallsAfterCap: number | undefined;
  const webSearchAgent: SourcingChatAgentPort = Object.freeze({
    respond: async (request: SourcingChatAgentRequest) => {
      if (request.tools === null || request.tools.hostedWebSearch === null) {
        throw new Error("expected hosted web search to be offered");
      }
      const firstSearch = await request.tools.recordHostedRound({
        sources: [
          {
            title: "YC W21 batch",
            url: "https://www.ycombinator.com/companies?batch=W21",
          },
        ],
        webSearchCalls: 1,
      });
      if (firstSearch.outcome !== "ok") {
        throw new Error("expected the first hosted round to record");
      }
      const secondSearch = await request.tools.recordHostedRound({
        sources: [
          { title: null, url: "https://en.wikipedia.org/wiki/Y_Combinator" },
        ],
        webSearchCalls: 1,
      });
      if (secondSearch.outcome !== "ok") {
        throw new Error("expected the second hosted round to record");
      }
      remainingCallsAfterCap = request.tools.hostedWebSearch.remainingCalls();

      const callId = "web-search-resolve-call-1";
      const outcome = await request.tools.executeRound([
        Object.freeze({
          callId,
          name: "resolve",
          rawArguments: JSON.stringify({
            kind: "company",
            queries: ["Ramp"],
          }),
        }),
      ]);
      if (outcome.outcome !== "completed") {
        throw new Error("expected completed");
      }
      const raw = outcome.outputs.find((o) => o.callId === callId)?.output;
      const parsed = JSON.parse(raw ?? "{}") as {
        untrustedToolResult?: {
          results?: readonly {
            matches?: readonly { companyId: number; name: string }[];
          }[];
        };
      };
      const match =
        parsed.untrustedToolResult?.results?.[0]?.matches?.[0] ?? null;
      if (match === null) throw new Error("expected a resolved company");

      return Object.freeze({
        assumptions: Object.freeze([
          "Searched the web for the YC W21 batch, then resolved the named company.",
        ]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: `I searched the web for the YC W21 batch and resolved ${match.name}.`,
        spec: Object.freeze({
          filters: Object.freeze([
            Object.freeze({
              companyIds: Object.freeze([match.companyId]),
              field: "past_company",
              max: null,
              min: null,
              mode: "include",
              radiusKm: null,
              values: Object.freeze([match.name]),
            }),
          ]),
          ranking: Object.freeze([]),
          sort: "stable",
        }),
      });
    },
  });

  const webSearchCompleted = await runWorkerOnce(
    worker,
    webSearchAgent,
    webSearchPublication.envelope,
    { resolve: fakeResolveForWebSearch },
  );
  if (webSearchCompleted.error !== undefined) fail();
  if (remainingCallsAfterCap !== 0) fail();

  const webSearchSettled = await owner.query<{
    filters_json: unknown;
    tool_call_count: number;
    turn_status: string;
    web_sources_json: unknown;
  }>(
    `select
       turn_row.status as turn_status,
       turn_row.tool_call_count,
       turn_row.web_sources_json,
       version_row.filters_json
     from app.sourcing_chat_turns as turn_row
     left join app.strategy_versions as version_row
       on version_row.id = turn_row.result_version_id
     where turn_row.id = $1::uuid`,
    [webSearchRequested.turn.turnId],
  );
  const webSearchRow = webSearchSettled.rows[0];
  const webSearchFilters = isRecord(webSearchRow?.filters_json)
    ? webSearchRow.filters_json.filters
    : undefined;
  const webSearchCompanyFilter = Array.isArray(webSearchFilters)
    ? webSearchFilters.find(
        (filter: unknown) =>
          isRecord(filter) && filter.field === "past_company",
      )
    : undefined;
  if (
    webSearchRow?.turn_status !== "succeeded" ||
    // Two hosted searches plus one resolve call.
    webSearchRow.tool_call_count !== 3 ||
    !Array.isArray(webSearchRow.web_sources_json) ||
    webSearchRow.web_sources_json.length !== 2 ||
    !isRecord(webSearchCompanyFilter) ||
    JSON.stringify(webSearchCompanyFilter.companyIds) !==
      JSON.stringify([fakeResolvedCompanies.Ramp.companyId]) ||
    JSON.stringify(webSearchCompanyFilter.values) !==
      JSON.stringify([fakeResolvedCompanies.Ramp.name])
  ) {
    fail();
  }
  if (fakeResolveForWebSearch.resolveCalls.length !== 1) fail();

  // ---- S4 (PRO-304): estimate_checklist samples a checklist draft through
  // the real preview port, prices a bounded, most-frequent-employer-first
  // company-facts fetch trimmed to its own twelve-credit ceiling, persists
  // the kept estimate, and refuses a redundant re-estimate against an
  // unchanged base with no further preview or company-facts dispatch. ----
  await exerciseChatEstimate(owner, web, worker, input);
}

const estimateCurrentCompanyId = 9_500_000;
const estimateFirstUncachedCompanyId = 9_500_001;
const estimateProfileCount = 100;
const estimatePastEmployersPerProfile = 4;
const estimateCeilingMilli = 12_000;
const estimatePeoplePriceMilli = 3_000;
const estimateCompanySnapshotPriceMilli = 30;
const estimateMaxAffordableCompanies = Math.floor(
  (estimateCeilingMilli - estimatePeoplePriceMilli) /
    estimateCompanySnapshotPriceMilli,
);

/** One synthetic profile with four distinct, never-cached past employers
 * (`estimatePastEmployersPerProfile` each) so the whole hundred-person
 * sample names four hundred distinct companies -- comfortably more than
 * `estimateMaxAffordableCompanies` (300) can ever afford, proving the trim
 * rather than merely exercising an unreached code path. */
function estimateProfile(index: number) {
  const personId = `estimate-${index}`;
  const past = Array.from(
    { length: estimatePastEmployersPerProfile },
    (_unused, employerIndex) => {
      const companyId =
        estimateFirstUncachedCompanyId +
        index * estimatePastEmployersPerProfile +
        employerIndex;
      return Object.freeze({
        crustdata_company_id: companyId,
        end_date: "2021-01",
        name: `Estimate Employer ${companyId}`,
        start_date: "2019-01",
        title: "Engineer",
      });
    },
  );
  return Object.freeze({
    basic_profile: Object.freeze({
      current_title: "Engineer",
      headline: "Engineer",
      location: "New York, NY",
      name: `Estimate Person ${index}`,
    }),
    crustdata_person_id: personId,
    education: Object.freeze({ schools: Object.freeze([]) }),
    experience: Object.freeze({
      employment_details: Object.freeze({
        current: Object.freeze([
          Object.freeze({
            crustdata_company_id: estimateCurrentCompanyId,
            name: "Estimate Current Co",
            start_date: "2024-01",
            title: "Engineer",
          }),
        ]),
        past,
      }),
    }),
    professional_network: Object.freeze({}),
    social_handles: Object.freeze({
      professional_network_identifier: Object.freeze({
        profile_url: `https://www.linkedin.com/in/estimate-${index}`,
      }),
    }),
  });
}

const estimateProfiles = Object.freeze(
  Array.from({ length: estimateProfileCount }, (_unused, index) =>
    estimateProfile(index),
  ),
);

/** A checklist draft needing company facts (`employer_definition`) but no
 * role/company tenure requirement, so `deriveSafeNarrowing` leaves it
 * byte-identical -- the "unchanged base" refusal this scenario's second
 * turn proves depends on that idempotence. */
const estimateSpec = Object.freeze({
  definitions: Object.freeze([
    Object.freeze({
      id: "high-growth-def",
      kind: "company_class" as const,
      name: "High growth",
      predicate: Object.freeze({
        foundedAfter: null,
        measured: "today" as const,
        minHeadcountGrowthPctPerYear: 20,
        minTotalRaisedUsd: 20_000_000,
        notAcquired: true,
        notPublic: true,
      }),
    }),
  ]),
  filters: Object.freeze([
    Object.freeze({
      companyIds: null,
      field: "current_title" as const,
      max: null,
      min: null,
      mode: "include" as const,
      radiusKm: null,
      values: Object.freeze(["Engineer"]),
    }),
  ]),
  kind: "checklist" as const,
  notes: Object.freeze({
    answers: Object.freeze([]),
    assumptions: Object.freeze([]),
  }),
  ranking: Object.freeze([]),
  requirements: Object.freeze([
    Object.freeze({
      allowance: Object.freeze({ max: null, min: null }),
      id: "high-growth",
      label: "Worked at a high-growth company",
      origin: "agent" as const,
      rule: Object.freeze({
        definitionId: "high-growth-def",
        kind: "employer_definition" as const,
        quantifier: "any" as const,
      }),
    }),
  ]),
  schemaVersion: 1 as const,
  sort: "stable" as const,
});

/** In-memory `CompanyFactsProviderPort`: every requested id gets an
 * identical, definition-passing snapshot, and `enrich` (history) is never
 * called -- the estimate only ever prices a snapshot. */
class FakeChatEstimateCompanyFactsProvider implements CompanyFactsProviderPort {
  public requestedIds: number[] = [];

  async enrich(): Promise<never> {
    throw new Error("The estimate must never request company history.");
  }

  async searchByIds(companyIds: readonly number[]) {
    this.requestedIds.push(...companyIds);
    return Object.freeze({
      creditsUsedMilli: companyIds.length * estimateCompanySnapshotPriceMilli,
      results: Object.freeze(
        companyIds.map((id) =>
          Object.freeze({
            acquisitionStatus: null,
            growthPctTwelveMonthToday: 25,
            headcountTotal: null,
            ipoOn: null,
            lastFundraiseOn: null,
            lastRoundType: null,
            name: null,
            providerCompanyId: id,
            totalInvestmentUsd: 30_000_000,
            yearFounded: 2015,
          }),
        ),
      ),
    });
  }
}

function estimateCompanyFactsPorts(
  worker: Database,
  provider: CompanyFactsProviderPort,
): SourcingRunScanCompanyFactsPorts {
  return Object.freeze({
    clock: Object.freeze({
      now: () => new Date(),
      sleep: async () => undefined,
    }),
    provider,
    store: Object.freeze({
      admitCompanyFactFetch: (
        ...arguments_: Parameters<Database["admitCompanyFactFetch"]>
      ) => worker.admitCompanyFactFetch(...arguments_),
      loadCompanyFacts: (
        ...arguments_: Parameters<Database["loadCompanyFacts"]>
      ) => worker.loadCompanyFacts(...arguments_),
      recordHistory: (...arguments_: Parameters<Database["recordHistory"]>) =>
        worker.recordHistory(...arguments_),
      recordSnapshots: (
        ...arguments_: Parameters<Database["recordSnapshots"]>
      ) => worker.recordSnapshots(...arguments_),
      reserveHistory: (...arguments_: Parameters<Database["reserveHistory"]>) =>
        worker.reserveHistory(...arguments_),
      reserveSnapshots: (
        ...arguments_: Parameters<Database["reserveSnapshots"]>
      ) => worker.reserveSnapshots(...arguments_),
    }),
  });
}

async function exerciseChatEstimate(
  owner: Client,
  web: Database,
  worker: Database,
  input: ChatFixture,
): Promise<void> {
  const provider = new FakeChatEstimateCompanyFactsProvider();
  let previewCalls = 0;
  const preview: SourcingPeoplePreviewPort = Object.freeze({
    previewPeople: async () => {
      previewCalls += 1;
      return Object.freeze({
        creditsUsedMilli: null,
        dispatched: true,
        outcome: "accepted" as const,
        profiles: estimateProfiles,
        remarks: Object.freeze([]),
        totalCount: estimateProfileCount,
        totalCountRelation: null,
      });
    },
    provider: "crust" as const,
  });

  const requested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "Find engineers who worked at high-growth companies",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!requested.ok) fail();
  const publisher = new RecordingEventPublisher();
  const dispatched = await scanGenericDispatcher(worker, publisher);
  if (dispatched.error !== undefined) fail();
  const publication = publisher.published.find(
    (event) => event.externalEventId === requested.turn.outboxEventId,
  );
  if (publication === undefined) fail();

  const estimatingAgent: SourcingChatAgentPort = Object.freeze({
    respond: async (request: SourcingChatAgentRequest) => {
      if (request.tools === null) throw new Error("expected tools");
      const outcome = await request.tools.executeRound([
        Object.freeze({
          callId: "estimate-1",
          name: estimateChecklistToolName,
          rawArguments: JSON.stringify({ spec: estimateSpec }),
        }),
      ]);
      if (outcome.outcome !== "completed") {
        throw new Error("expected completed");
      }
      return Object.freeze({
        assumptions: Object.freeze([]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: "About how many people match, before running the full scan.",
        spec: estimateSpec,
      });
    },
  });

  const completed = await runWorkerOnce(
    worker,
    estimatingAgent,
    publication.envelope,
    {
      companyFacts: estimateCompanyFactsPorts(worker, provider),
      preview,
    },
  );
  if (completed.error !== undefined) fail();

  const settled = await owner.query<{
    estimate_json: Readonly<{
      companyCreditsMilli: number;
      matchCount: number;
    }> | null;
    result_version_id: string | null;
    turn_status: string;
  }>(
    `select status as turn_status, result_version_id, estimate_json
     from app.sourcing_chat_turns where id = $1::uuid`,
    [requested.turn.turnId],
  );
  const settledRow = settled.rows[0];
  if (
    settledRow?.turn_status !== "succeeded" ||
    settledRow.result_version_id === null ||
    settledRow.estimate_json === null ||
    settledRow.estimate_json.companyCreditsMilli >
      estimateCeilingMilli - estimatePeoplePriceMilli ||
    previewCalls !== 1 ||
    provider.requestedIds.length === 0 ||
    provider.requestedIds.length > estimateMaxAffordableCompanies
  ) {
    fail();
  }

  const reloaded = await loadSourcingWorkspace(
    web,
    { actorAuthUserId: input.authUserId, actorMemberId: input.memberId },
    input.roleId,
    input.strategyId,
  );
  if (
    !reloaded.ok ||
    reloaded.snapshot.latestEstimate === null ||
    reloaded.snapshot.currentVersion?.id !== settledRow.result_version_id
  ) {
    fail();
  }

  // ---- A second turn calling estimate_checklist against the exact same,
  // unchanged base spends no further preview or company-facts call. ----
  const secondRequested = await requestSourcingChatTurn(web, {
    actorAuthUserId: input.authUserId,
    actorMemberId: input.memberId,
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    message: "How many would that be again?",
    roleId: input.roleId,
    strategyId: input.strategyId,
  });
  if (!secondRequested.ok) fail();
  const secondPublisher = new RecordingEventPublisher();
  const secondDispatched = await scanGenericDispatcher(worker, secondPublisher);
  if (secondDispatched.error !== undefined) fail();
  const secondPublication = secondPublisher.published.find(
    (event) => event.externalEventId === secondRequested.turn.outboxEventId,
  );
  if (secondPublication === undefined) fail();

  let secondToolResult: string | null = null;
  const secondEstimatingAgent: SourcingChatAgentPort = Object.freeze({
    respond: async (request: SourcingChatAgentRequest) => {
      if (request.tools === null) throw new Error("expected tools");
      const outcome = await request.tools.executeRound([
        Object.freeze({
          callId: "estimate-2",
          name: estimateChecklistToolName,
          rawArguments: JSON.stringify({ spec: estimateSpec }),
        }),
      ]);
      if (outcome.outcome !== "completed") {
        throw new Error("expected completed");
      }
      secondToolResult = outcome.outputs[0]?.output ?? null;
      return Object.freeze({
        assumptions: Object.freeze([]),
        costMinor: 0,
        inputTokenCount: 0,
        outcome: "drafted" as const,
        outputTokenCount: 0,
        questions: null,
        reply: "Still about the same.",
        spec: estimateSpec,
      });
    },
  });

  const secondCompleted = await runWorkerOnce(
    worker,
    secondEstimatingAgent,
    secondPublication.envelope,
    {
      companyFacts: estimateCompanyFactsPorts(worker, provider),
      preview,
    },
  );
  if (secondCompleted.error !== undefined) fail();

  if (
    previewCalls !== 1 ||
    provider.requestedIds.length > estimateMaxAffordableCompanies ||
    secondToolResult === null ||
    JSON.parse(secondToolResult).untrustedToolResult?.status !== "unchanged"
  ) {
    fail();
  }
}

async function removeFixture(owner: Client, input: ChatFixture): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    // The resolve and preview_people exercises admit through the shared
    // account-wide Crust pacing gate; reset it so a later run of this or
    // another verifier never inherits its state, following
    // `verify-sourcing-run-integration.ts`'s own teardown.
    await owner.query("delete from app.crust_token_rate_gate where singleton");
    // S4 (PRO-304): the estimate exercise's synthetic company-facts cache
    // rows are global, not Role-scoped, so they need their own cleanup by id
    // range rather than the Role cascade below.
    await owner.query(
      `delete from app.company_facts
       where case when provider_company_id ~ '^[0-9]{1,9}$'
                  then provider_company_id::integer end between 9500000 and 9500400`,
    );
    await owner.query(
      `delete from app.outbox_events where aggregate_id in (
         select id from app.sourcing_chat_turns where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.job_runs where subject_id in (
         select id from app.sourcing_chat_turns where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      `delete from app.ai_runs where id in (
         select ai_run_id from app.sourcing_chat_turns where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query(
      "delete from app.sourcing_chat_turns where role_id = $1::uuid",
      [input.roleId],
    );
    await owner.query(
      `delete from app.strategy_versions where strategy_id in (
         select id from app.strategies where role_id = $1::uuid
       )`,
      [input.roleId],
    );
    await owner.query("delete from app.strategies where role_id = $1::uuid", [
      input.roleId,
    ]);
    await owner.query(
      "delete from app.idempotency_records where scope = $1::text",
      [`sourcing_chat_turn:${input.roleId}`],
    );
    await owner.query(
      "delete from app.audit_events where member_id = $1::uuid",
      [input.memberId],
    );
    await owner.query(
      "delete from app.role_brain_items where role_brain_version_id = $1::uuid",
      [input.roleBrainVersionId],
    );
    await owner.query(
      "delete from app.role_brain_versions where id = $1::uuid",
      [input.roleBrainVersionId],
    );
    await owner.query("delete from app.role_brains where id = $1::uuid", [
      input.roleBrainId,
    ]);
    await owner.query("delete from app.roles where id = $1::uuid", [
      input.roleId,
    ]);
    await owner.query("delete from app.companies where id = $1::uuid", [
      input.companyId,
    ]);
    await owner.query("delete from app.members where id = $1::uuid", [
      input.memberId,
    ]);
    await owner.query("reset role");
    await owner.query("delete from auth.users where id = $1::uuid", [
      input.authUserId,
    ]);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

export async function verifySourcingChatIntegration(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) {
    reportWorkflowRuntimeChildFailure("prepare");
    fail();
  }
  const input = fixture();
  const owner = new Client({
    application_name: "provena_sourcing_chat_integration_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let web: Database | undefined;
  let worker: Database | undefined;
  let connected = false;
  let inserted = false;
  let failed = false;
  let stage: WorkflowRuntimeChildStage = "topology";
  const cleanupFailed = (caught?: unknown): void => {
    reportWorkflowRuntimeChildFailure("cleanup", caught);
    failed = true;
  };
  try {
    const topology = await verifyLocalSupabaseTopology(
      prepared.session.runtime,
    );
    if (!("state" in topology) || topology.state !== "ready") fail();
    stage = "fixture";
    await owner.connect();
    connected = true;
    web = createDatabase(localWebDatabaseUrl, { runtime: "web" });
    worker = createDatabase(localWorkerDatabaseUrl, { runtime: "worker" });
    await insertFixture(owner, input);
    inserted = true;
    stage = "exercise";
    await exercise(owner, web, worker, input);
  } catch (caught) {
    reportWorkflowRuntimeChildFailure(stage, caught);
    failed = true;
  } finally {
    if (worker !== undefined) await worker.close().catch(cleanupFailed);
    if (web !== undefined) await web.close().catch(cleanupFailed);
    if (connected && inserted) {
      await removeFixture(owner, input).catch(cleanupFailed);
    }
    if (connected) await owner.end().catch(cleanupFailed);
    if (!prepared.session.dispose()) cleanupFailed();
  }
  if (failed) fail();
}
